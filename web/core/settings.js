// What the page remembers between visits, and what it starts with.

import { CHECK_PROMPT } from '../data/check.js';
import { merged } from '../data/merge.js';

const STORAGE_KEY = 'anima_studio';
const TAB_KEY = 'anima_studio_tab';
// The ControlNet weights made for Anima Base 1.0
const CONTROL_MODEL = 'anima-lllite-any-test-like-v2.safetensors';

export const DEFAULTS = {
    tab: 'generate',
    barHidden: false,
    // The sections of the bar that are open, by their place; each one folds on its own
    sectionsOpen: [],
    // The language of the interface; empty is the one of the browser
    language: '',
    // The pages and blocks the user has switched off (data/features.js)
    off: [],
    // The columns the user has made wider or narrower, in pixels
    widths: {},
    // Previews of LoRAs for adults are blurred
    blurPreviews: true,
    // The picture is shown while it is drawn
    livePreview: true,
    // Refreshed at every so many steps
    livePreviewEvery: 10,
    // Through the decoder of the components: sharper, and the generation is slower
    sharpPreview: false,
    // What the searches of LoRAs were left at: the library, the comparing, the generation
    shelf: { query: '', base: '', folder: '*', tag: '', sort: 'title', favorite: false },
    // The folded folders of the tree of the library
    shelfClosed: [],
    labFilter: { query: '', folder: '*' },
    pickerFilter: { query: '', anima: true },
    // Blocks the user has opened or closed, and whether the queue is out
    shown: {},
    queueShown: false,
    notify: false,

    // Generation
    prompt: 'masterpiece, best quality, score_7, ',
    negative: 'worst quality, low quality, score_1, score_2, score_3, artist name, blurry, jpeg artifacts, lowres',
    model: 'anima-aesthetic-v1.1.safetensors',
    // Files of the loaders; empty is the one the studio names itself (pipeline.js)
    clipModel: '',
    vaeModel: '',
    // The list of models is cut to the names with Anima in them unless this is on
    allModels: false,
    sampler: 'euler_ancestral',
    scheduler: 'simple',
    ratio: '2:3',
    megapixels: 1,
    width: 1024,
    height: 1024,
    seed: 0,
    randomSeed: true,
    // 0 is off
    variationStrength: 0,
    variationSeed: 0,
    runs: 1,
    loras: [],
    lorasOn: true,
    // Steps and CFG are remembered without Turbo and for each Turbo LoRA
    full: { steps: 25, cfg: 4 },
    turbo: false,
    turboLora: '',
    turboPresets: {},
    autoDetail: false,
    autoUpscale: false,

    // ControlNet
    // The character reference: its pictures and how hard they pull; the weights are found at start
    refOn: false,
    refKind: 'adapter',
    refFidelity: 1,
    refMegapixels: 1,
    refImage: null,
    refImage2: null,
    refStrength: 1,
    refGuidance: 1,
    refModel: '',
    // Regions: rectangles of the picture, each with a text of its own
    regionsOn: false,
    regions: [],
    // Put before the text of every region
    regionsPrefix: '',
    regionsSoft: false,
    regionsClose: false,
    controlOn: false,
    controlImage: null,
    controlMatch: true,
    controlModel: CONTROL_MODEL,
    controlStrength: 0.85,
    controlStart: 0,
    controlEnd: 1,
    controlPrepare: 'gray',
    controlLow: 0.05,
    controlHigh: 0.12,
    controlCut: 0,
    controlBlur: 0,
    controlDepthSize: 1008,
    controlDepthNorm: 'min_max',

    // The variants of the last grid and the pictures that have arrived
    gridOn: false,
    gridParam: 'cfg',
    gridValues: '',
    grid: null,

    // The scene: mannequins and things in space, the camera over them and the poses the user keeps
    sceneCommon: 'masterpiece, best quality, score_7, city park, daylight, full body',
    sceneItems: [],
    sceneCamera: { yaw: 0, pitch: 8, far: 4 },
    scenePoses: [],
    sceneWide: false,
    sceneStrength: 0.65,
    sceneEnd: 0.35,
    sceneRuns: 1,

    // The tabs that rework a picture keep counts of their own
    i2iImage: null,
    i2iPrompt: '',
    i2iDenoise: 0.6,
    // 'picture' keeps its proportions, 'generation' takes the size set there
    i2iSize: 'picture',
    i2iRuns: 1,
    upscaleImage: null,
    upscaleFactor: 2,
    upscaleModel: '',
    upscaleRedraw: true,
    upscaleDenoise: 0.3,
    upscalePrompt: '',
    upscaleStepsOn: false,
    upscaleSteps: 10,
    upscaleRuns: 1,

    detailImage: null,
    detailFound: null,
    detailStyle: '',
    detailFace: true,
    detailHand: false,
    detailOwn: '',
    detailDenoise: 0.4,
    detailThreshold: 0.5,
    detailPrompt: '',
    detailStepsOn: false,
    detailSteps: 10,
    detailRuns: 1,

    inpaintImage: null,
    inpaintStrokes: [],
    inpaintPrompt: '',
    inpaintDenoise: 0.75,
    inpaintContext: 2,
    inpaintWhole: false,
    inpaintSize: 0,
    inpaintBrush: 60,
    inpaintAlpha: 1,
    inpaintSoft: 0,
    inpaintGuide: true,
    inpaintMode: 'mask',
    inpaintColor: '#d03040',
    inpaintRuns: 1,

    // The canvas: the picture as it is now, the steps it went through, what waits to be kept
    canvasImage: null,
    canvasSteps: [],
    canvasAt: 0,
    canvasVariants: [],
    canvasPicked: 0,
    canvasStrokes: [],
    // What the mask of the canvas is looked for by
    canvasWords: '',
    // Works that were closed or replaced, the latest first, to go back to
    canvasClosed: [],
    canvasTool: 'mask',
    canvasPrompt: '',
    canvasDenoise: 0.75,
    canvasRectDenoise: 0.45,
    canvasI2iDenoise: 0.6,
    canvasContext: 2,
    canvasWhole: false,
    canvasSize: 0,
    canvasI2iFactor: 1,
    canvasUpscaleModel: '',
    canvasGuide: true,
    canvasBrush: 60,
    canvasAlpha: 1,
    canvasSoft: 0,
    canvasColor: '#d03040',
    canvasRuns: 1,
    canvasGrow: { left: 0, top: 0, right: 0, bottom: 0 },
    canvasRatio: '',
    canvasExtendDenoise: 1,
    canvasFound: null,
    canvasFace: true,
    canvasHand: false,
    canvasOwn: '',
    canvasThreshold: 0.5,
    canvasPlacesDenoise: 0.4,
    // What the sketch leads: only the painted place, or the whole picture by colours or lines
    canvasFollow: 'patch',
    canvasFollowDenoise: 0.8,
    canvasLineStrength: 0.7,

    captionImage: null,
    captionMode: 'tags',
    captionThreshold: 0.35,
    captionResult: '',

    // Enlarging a prompt
    enhancePrompt: '',
    enhanceEngine: 'tipo',
    enhanceWhat: 'both',
    enhanceLength: 'short',
    enhanceResult: '',
    enhanceCount: 1,
    enhanceAuto: false,
    // What the models are told; empty is the standard
    enhanceAsk: '',
    enhanceAskGemma: '',
    enhanceRating: '',
    enhanceQuality: '',
    enhanceArtist: '',
    enhanceCharacter: '',
    enhanceSeries: '',

    // Checking a list
    checkPrompt: CHECK_PROMPT,
    checkPrompts: {},
    checkSize: 12,
    checkFrom: 1,
    check: null,

    // The LoRA lab
    lab: {
        picked: [], own: {}, prompts: '', negative: '', weights: '', words: true, baseline: true,
        seed: '', steps: '', cfg: '', ratio: '2:3', megapixels: '0.6', result: null,
    },
};

const kindOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

// The values whose name the page knows and whose kind is the one it expects: what is read
// from a picture file may hold anything
export function knownSettings(values, defaults) {
    return Object.fromEntries(Object.entries(values).filter(([name, value]) => {
        if (!Object.hasOwn(defaults, name)) return false;
        const [expected, given] = [kindOf(defaults[name]), kindOf(value)];
        // Pictures and the like start empty
        if (expected === 'null') return given === 'null' || given === 'object';
        return given === expected && (given !== 'number' || Number.isFinite(value));
    }));
}

const copy = (value) => JSON.parse(JSON.stringify(value));

export class Settings {
    // What this tab had when it last wrote, to tell its own changes from those of others
    #base;

    constructor() {
        // The settings themselves; the object stays the same for the life of the page
        this.values = { ...structuredClone(DEFAULTS), ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
        // The page a tab shows is its own: a reload does not take it to where another one is
        this.values.tab = sessionStorage.getItem(TAB_KEY) ?? this.values.tab;
        this.#base = copy(this.values);
    }

    store() {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
        const mine = copy(this.values);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored ? merged(this.#base, mine, stored) : mine));
        sessionStorage.setItem(TAB_KEY, mine.tab);
        this.#base = mine;
    }

    turboPreset() {
        return (this.values.turboPresets[this.values.turboLora] ??= { steps: 10, cfg: 1, turboStrength: 1 });
    }

    // Steps and CFG of the next run
    preset() {
        return this.values.turbo && this.values.turboLora !== '' ? this.turboPreset() : this.values.full;
    }
}
