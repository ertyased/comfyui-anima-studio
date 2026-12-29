import { t } from '../i18n/index.js';
// A ComfyUI graph in API format, put together stage by stage. A subclass says what
// kind of run it is; its parameters are gathered by its page, it knows no settings.

export const SAVE_NODE = 'save';
// The files of the Anima loaders unless the settings name others
export const DEFAULT_CLIP = 'qwen_3_06b_base.safetensors';
export const DEFAULT_VAE = 'qwen_image_vae.safetensors';
export const isVace = (weights) => /vace/i.test(weights ?? '');

export const node = (class_type, inputs) => ({ class_type, inputs });

// ComfyUI names a file with its subfolder: a bare name of an encoder or a VAE gets the
// one it lies in. `listed` has the clipFiles and vaeFiles of ComfyUI
export function locateLoaders(graph, { clipFiles = [], vaeFiles = [] } = {}) {
    const loaders = { CLIPLoader: ['clip_name', clipFiles], VAELoader: ['vae_name', vaeFiles] };
    for (const { class_type, inputs } of Object.values(graph)) {
        const [key, files] = loaders[class_type] ?? [];
        if (!key || files.includes(inputs[key])) continue;
        inputs[key] = files.find((file) => file.split(/[\\/]/).pop() === inputs[key]) ?? inputs[key];
    }
}

// Tiles keep the video memory of a large picture in bounds
const TILES = { tile_size: 1024, overlap: 128, temporal_size: 64, temporal_overlap: 8 };

// The detector is the same for the detailer and for the search before it
const DETECT = { refine_iterations: 2, individual_masks: true };

export class Pipeline {
    // What the queue calls a run of this kind
    static kind = t('kind.run');
    // The stages a run goes through, as [name, nodes that mark it]. Loaders are left out:
    // ComfyUI may run them long before the stage they serve
    static stagePlan = [];

    graph = {};

    // Adds a node and returns the link to its first output
    add(id, classType, inputs) {
        this.graph[id] = node(classType, inputs);
        return [id, 0];
    }

    get kind() {
        return this.constructor.kind;
    }

    // { names, of: node id -> index of its stage }, null for a run of one stage
    get stages() {
        const present = this.constructor.stagePlan.filter(([, nodes]) => nodes.some((id) => this.graph[id]));
        if (present.length < 2) return null;
        const of = Object.fromEntries(present.flatMap(([, nodes], index) => nodes.map((id) => [id, index])));
        return { names: present.map(([name]) => name), of };
    }

    save(images, prefix) {
        this.add(SAVE_NODE, 'SaveImage', { images, filename_prefix: prefix });
        return this;
    }

    // The picture is only shown, not kept in the output folder
    previewOnly() {
        this.graph[SAVE_NODE] = node('PreviewImage', { images: this.graph[SAVE_NODE].inputs.images });
        return this;
    }

    // The loaders, LoRAs and texts every picture is made with
    modelChain({ model: name, clip: clipFile, vae: vaeFile, loras, turbo, negative }, text) {
        let model = this.add('unet', 'UNETLoader', { unet_name: name, weight_dtype: 'default' });
        let clip = this.add('clip', 'CLIPLoader', { clip_name: clipFile || DEFAULT_CLIP, type: 'stable_diffusion', device: 'default' });
        const vae = this.add('vae', 'VAELoader', { vae_name: vaeFile || DEFAULT_VAE });

        loras.filter((lora) => lora.active).forEach((lora, index) => {
            const id = index ? `loras_${index + 1}` : 'loras';
            this.add(id, 'LoraLoader', {
                model,
                clip,
                lora_name: lora.file ?? lora.name,
                strength_model: lora.strength,
                strength_clip: lora.clipStrength,
            });
            model = [id, 0];
            clip = [id, 1];
        });
        const positive = this.add('positive', 'CLIPTextEncode', { clip, text });
        const negated = this.add('negative', 'CLIPTextEncode', { clip, text: negative });
        if (turbo) {
            model = this.add('turbo', 'LoraLoaderModelOnly', { model, lora_name: turbo.file, strength_model: turbo.strength });
        }
        return { model, clip, vae, positive, negative: negated };
    }

    // `variation` mixes the noise of a second seed into that of the first
    sample(id, { seed, steps, cfg, sampler, scheduler, variation }, { model, positive, negative, latent }, denoise) {
        return this.add(id, variation ? 'AnimaStudioVariationSampler' : 'KSampler', {
            ...(variation && { variation_seed: variation.seed, variation_strength: variation.strength }),
            model,
            positive,
            negative,
            latent_image: latent,
            seed,
            steps,
            cfg,
            sampler_name: sampler,
            scheduler,
            denoise,
        });
    }

    // Enlarges pixels, with an upscale model if one is chosen, and lets Anima redraw the
    // details. `redraw` gives the model and texts of the redraw; `prefix` keeps its nodes
    // apart from those of a generation
    enlarge(pixels, { size: [width, height], model: upscaleModel, redraw: wanted, denoise, steps, crop = 'disabled' }, run, redraw, prefix = '') {
        if (upscaleModel) {
            const loaded = this.add('upscale_model', 'UpscaleModelLoader', { model_name: upscaleModel });
            pixels = this.add('enlarged', 'ImageUpscaleWithModel', { upscale_model: loaded, image: pixels });
        }
        pixels = this.add('scaled', 'ImageScale', { image: pixels, upscale_method: 'lanczos', width, height, crop });
        if (!wanted) return pixels;

        const { model, positive, negative } = redraw();
        const vae = ['vae', 0];
        const latent = this.add(`${prefix}encoded`, 'VAEEncodeTiled', { pixels, vae, ...TILES });
        const sampled = this.sample(`${prefix}sampler`, { ...run, steps, variation: null }, { model, positive, negative, latent }, denoise);
        return this.add(`${prefix}decode`, 'VAEDecodeTiled', { samples: sampled, vae, ...TILES });
    }

    // Finds what is asked for on an image of the graph; the masks are the node `find`
    findPlaces(image, { finder, targets, threshold }, how = {}) {
        this.add('finder', 'CheckpointLoaderSimple', { ckpt_name: finder });
        this.add('targets', 'CLIPTextEncode', { clip: ['finder', 1], text: targets });
        return this.add('find', 'SAM3_Detect', {
            model: ['finder', 0],
            image,
            conditioning: ['targets', 0],
            threshold,
            ...DETECT,
            ...how,
        });
    }

    // The node of the studio that redraws pieces of an image in a large size
    redrawPlaces(id, run, { image, masks, model, denoise, steps = run.steps }, extra = {}) {
        return this.add(id, 'AnimaStudioDetail', {
            image,
            masks,
            model,
            positive: ['positive', 0],
            negative: ['negative', 0],
            vae: ['vae', 0],
            seed: run.seed,
            steps,
            cfg: run.cfg,
            sampler_name: run.sampler,
            scheduler: run.scheduler,
            denoise,
            size: 1024,
            ...extra,
        });
    }
}
