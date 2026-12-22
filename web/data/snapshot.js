// What a picture was made with, as far as "take the settings" needs it.

import { templateOf } from './templates.js';

const UPSCALE_SETTINGS = ['upscaleFactor', 'upscaleModel', 'upscaleRedraw', 'upscaleDenoise', 'upscalePrompt',
    'upscaleStepsOn', 'upscaleSteps'];
const DETAIL_SETTINGS = ['detailFace', 'detailHand', 'detailOwn', 'detailDenoise', 'detailThreshold',
    'detailStepsOn', 'detailSteps', 'detailStyle'];

// `values` are the settings as they are kept, `preset` those of the sampler in force and
// `from` the settings with the templates of this run filled in
export function snapshotOf(values, preset, seed, from) {
    const { steps, cfg, turboStrength } = preset;
    const { negative } = from;
    const template = templateOf({ prompt: values.prompt, negative: values.negative }, from);
    const { lorasOn, model, turbo, turboLora, sampler, scheduler, ratio, megapixels, width, height } = values;
    return structuredClone({
        prompt: from.prompt, negative, ...(template && { template }), loras: values.loras, lorasOn, model, turbo, turboLora,
        steps, cfg, turboStrength, sampler, scheduler, ratio, megapixels, width, height, seed,
        controlOn: values.controlOn, controlImage: values.controlImage, controlMatch: values.controlMatch,
        controlModel: values.controlModel, controlStrength: values.controlStrength,
        controlStart: values.controlStart, controlEnd: values.controlEnd,
        controlPrepare: values.controlPrepare, controlLow: values.controlLow, controlHigh: values.controlHigh,
        controlCut: values.controlCut, controlBlur: values.controlBlur,
        controlDepthSize: values.controlDepthSize, controlDepthNorm: values.controlDepthNorm,
        regionsOn: values.regionsOn,
        ...(values.regionsOn && { regions: from.regions, regionsPrefix: from.regionsPrefix, regionsSoft: values.regionsSoft, regionsClose: values.regionsClose }),
        refOn: values.refOn,
        ...(values.refOn && {
            refKind: values.refKind, refFidelity: values.refFidelity, refMegapixels: values.refMegapixels,
            refImage: values.refImage, refImage2: values.refImage2,
            refStrength: values.refStrength, refGuidance: values.refGuidance,
        }),
        autoDetail: values.autoDetail,
        autoUpscale: values.autoUpscale,
        ...(values.autoUpscale && Object.fromEntries(UPSCALE_SETTINGS.map((name) => [name, from[name]]))),
        // The settings of the detailer count only if it ran
        ...(values.autoDetail && Object.fromEntries(DETAIL_SETTINGS.map((name) => [name, from[name]]))),
    });
}
