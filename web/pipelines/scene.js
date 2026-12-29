// A scene: the silhouettes of the editor lead the places and poses, and what is written for
// each one is drawn inside its own.

import { Pipeline } from './pipeline.js';
import { t } from '../i18n/index.js';

// What to expect of a weight and an end, from "places only" (1) to "exactly" (5), as tried
// out. Both have to be high for the picture to keep close to the silhouettes
export function closeness(strength, end) {
    const rank = (value, steps) => 1 + steps.filter((step) => value >= step).length;
    return Math.min(rank(strength, [0.33, 0.45, 0.58, 0.73]), rank(end, [0.18, 0.25, 0.33, 0.43]));
}

export class ScenePipeline extends Pipeline {
    static kind = t('nav.scene');
    static stagePlan = [[t('nav.scene'), ['sampler', 'decode']]];

    constructor({ run, size: [width, height], map, regions, weights, own, closeContact, strength, end }) {
        super();
        const chain = this.modelChain(run, run.prompt);
        const latent = this.add('latent', 'EmptyLatentImage', { width, height, batch_size: 1 });
        const inputs = {};
        regions.forEach(({ mask, text }, index) => {
            inputs[`mask_${index + 1}`] = this.add(`region_mask_${index + 1}`, 'LoadImageMask', { image: mask, channel: 'red' });
            inputs[`text_${index + 1}`] = text;
        });
        const placed = this.add('regions', 'AnimaStudioRegions', {
            model: chain.model, clip: chain.clip, prompt: run.prompt, soft_borders: false, close_contact: closeContact, ...inputs,
        });
        const image = this.add('scene_map', 'LoadImage', { image: map });
        // The studio's node also fits the weights to an Anima of more blocks
        const guided = { model: placed, image, strength, start_percent: 0, end_percent: end };
        const model = own
            ? this.add('control', 'AnimaStudioLLLite', { ...guided, weights })
            : this.add('control', 'AnimaLLLiteApply_sdscripts', { ...guided, lllite_name: weights, preserve_wrapper: true });
        const sampled = this.sample('sampler', run, { model, positive: [placed[0], 1], negative: chain.negative, latent }, 1);
        this.save(this.add('decode', 'VAEDecode', { samples: sampled, vae: chain.vae }), 'AnimaStudio');
    }
}
