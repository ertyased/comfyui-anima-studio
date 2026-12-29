import { MAX_BLOCKS } from '../data/layout.js';
import { enhancerServer } from './enhancer.js';

// What this ComfyUI can do: the models and nodes it has. A missing one is an empty
// list or name, and the page that needs it says so.

// The number after the `v` of a file name, 0 without one
const version = (name) => Number(/_v(\d+)/i.exec(name)?.[1] ?? 0);

export async function discover(api) {
    const offered = (nodeClass, input) => api.options(nodeClass, input).catch(() => []);
    const has = (nodeClass, input) => api.options(nodeClass, input).then(() => true, () => false);

    // Without these the studio cannot work at all
    const [models, loraFiles, samplers, schedulers] = await Promise.all([
        api.options('UNETLoader', 'unet_name'),
        api.options('LoraLoaderModelOnly', 'lora_name'),
        api.options('KSampler', 'sampler_name'),
        api.options('KSampler', 'scheduler'),
    ]);

    const lllite = (await offered('AnimaLLLiteApply_sdscripts', 'lllite_name')).filter((name) => /anima/i.test(name));
    // LLLite and VACE weights need different addons, either of which may be missing.
    // Inpainting ones would need a mask
    const controlWeights = [
        ...lllite.filter((name) => /anima.*lllite/i.test(name) && !/inpaint|regional/i.test(name)),
        ...(await offered('ACN_ControlNetLoaderAdvanced', 'cnet')).filter((name) => /anima.*vace/i.test(name)),
    ];
    // Told apart by the name; the newest comes last
    const inpaintWeights = lllite.filter((name) => /anima.*inpaint/i.test(name)).sort().pop() ?? '';

    // The weights that read the coloured silhouettes of a scene
    // The studio's own node takes the scene weights without the LLLite nodes
    const hasStudioLllite = await has('AnimaStudioLLLite', 'weights');
    const sceneWeights = hasStudioLllite ? await offered('AnimaStudioLLLite', 'weights') : lllite;
    const regionalWeights = sceneWeights.filter((name) => /anima.*regional/i.test(name)).sort().pop() ?? '';
    // Without the LLLite nodes that list is empty whatever there is on the disk; and ComfyUI's
    // own loader takes such weights from another folder, where those nodes do not look
    const regional = async (nodeClass, input) => (await offered(nodeClass, input)).some((name) => /anima.*regional/i.test(name));
    const regionalOnDisk = Boolean(regionalWeights) || await regional('ControlNetLoader', 'control_net_name');
    const regionalElsewhere = !regionalOnDisk && await regional('ModelPatchLoader', 'name');

    // Their newest inputs: a ComfyUI not restarted since an update has nodes that would leave
    // further regions or the close contact out without a word, or fail in the detailer
    const hasRegionsNode = await has('AnimaStudioRegions', `text_${MAX_BLOCKS}`)
        && await has('AnimaStudioRegions', 'close_contact')
        && await has('AnimaStudioDetail', 'regions');

    const vaeFiles = await offered('VAELoader', 'vae_name');
    const [tagger = ''] = await offered('AnimaStudioTagger', 'model');
    // The route is there after a restart, with or without a model
    const enhancers = await enhancerServer.list().catch(() => null);
    const encoders = await offered('CLIPLoader', 'clip_name');
    // The smaller one first: it fits beside the other models
    const describer = await has('TextGenerate', 'sampling_mode')
        ? encoders.find((name) => /qwen3vl_4b/i.test(name)) ?? encoders.find((name) => /qwen3\.5/i.test(name)) ?? ''
        : '';

    const gemma = await has('TextGenerate', 'sampling_mode')
        ? encoders.find((name) => /gemma4_e4b/i.test(name)) ?? ''
        : '';

    const hasStudioNode = await has('AnimaStudioDetail', 'sampler_name');
    const finder = hasStudioNode
        ? (await offered('CheckpointLoaderSimple', 'ckpt_name')).find((name) => /sam3/i.test(name)) ?? ''
        : '';
    const depthModels = await offered('LoadDA3Model', 'model_name');

    // The character references: whether the node is there, and the newest of its weights.
    // Full precision goes before FP8
    const newest = (pattern) => loraFiles.filter((name) => pattern.test(name))
        .sort((a, b) => version(a) - version(b) || /fp8/i.test(b) - /fp8/i.test(a)).pop() ?? '';
    const references = {
        adapter: { hasNode: await has('AnimaRefAdapter', 'lora_name'), weights: newest(/anima_ref_adapter/i) },
        snapref: { hasNode: await has('SnapRefSimple', 'adapter'), weights: newest(/snapref_v3/i) },
        // Later versions are trained for a pose picture, which the studio does not give
        roleref: { hasNode: await has('AnimaRoleRefKVApply', 'adapter'), weights: newest(/anima-role-ref-kv-v2/i) },
    };

    return {
        models,
        clipFiles: await offered('CLIPLoader', 'clip_name'),
        vaeFiles,
        loraFiles,
        samplers,
        schedulers,
        controlWeights,
        references,
        inpaintWeights,
        regionalWeights,
        regionalOnDisk,
        regionalElsewhere,
        hasRegionsNode,
        hasStudioLllite,
        hasVariation: await has('AnimaStudioVariationSampler', 'variation_seed'),
        // The choice of what a redraw sees and of its size
        hasRedrawOptions: await has('AnimaStudioDetail', 'exact_size'),
        tagger,
        describer,
        gemma,
        enhancer: enhancers?.models?.[0] ?? '',
        hasEnhancer: Boolean(enhancers?.models),
        hasStudioNode,
        hasLllite: await has('AnimaLLLiteApply_sdscripts', 'lllite_name'),
        finder,
        depthModel: depthModels.find((name) => /mono/i.test(name)) ?? depthModels[0] ?? '',
        upscaleModels: await offered('UpscaleModelLoader', 'model_name'),
    };
}
