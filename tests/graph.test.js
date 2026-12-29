import { test } from 'node:test';
import assert from 'node:assert/strict';
import './language.js';
import { carryOver } from '../web/blocks/spots.js';
import { blurOf, hasSketch, markStrokes, sketchStrokes } from '../web/blocks/paint.js';
import { presetOf } from '../web/blocks/presets.js';
import { withChanges } from '../web/blocks/lists-editor.js';
import { queueRows } from '../web/blocks/queue.js';
import { listAt, suggestLists, asWritten, fragmentAt, suggest } from '../web/blocks/tags.js';
import { toEntry as toPicture } from '../web/blocks/gallery.js';
import { knownSettings } from '../web/core/settings.js';
import { checkPage, checkPrompt } from '../web/data/check.js';
import { appendPrompt, hasWord, mainText, replacePrompt, toggleWord } from '../web/data/prompt.js';
import { gridParams, parseValues, variants } from '../web/data/variants.js';
import { expandSettings, expander, missingLists, orderedIn, templateOf } from '../web/data/templates.js';
import { STARTER_LISTS } from '../web/data/starter-lists.js';
import { pictureTexts, pngTexts, readSettings } from '../web/data/meta.js';
import { snapshotOf } from '../web/data/snapshot.js';
import { canny, grayscale, shapeDepth } from '../web/data/prepare.js';
import { depthFileName } from '../web/comfy/depth.js';
import { toEntry } from '../web/lora/catalog.js';
import { turboFiles } from '../web/lora/turbo.js';
import { labPlan } from '../web/lora/plan.js';
import { CaptionPipeline, DepthPipeline } from '../web/pipelines/caption.js';
import { GenerationPipeline } from '../web/pipelines/generation.js';
import { captionParams } from '../web/pages/caption.js';
import { detailParams, detailTargets, findParams } from '../web/pages/detail.js';
import { generationParams } from '../web/pages/generate.js';
import { DEFAULTS } from '../web/core/settings.js';
import { inpaintParams } from '../web/pages/inpaint.js';
import { upscaleParams } from '../web/pages/upscale.js';
import { DetailPipeline, FindPipeline, InpaintPipeline, UpscalePipeline } from '../web/pipelines/rework.js';
import { locateLoaders } from '../web/pipelines/pipeline.js';
import { imageSize, resolution, upscaledSize } from '../web/pipelines/size.js';

// The graphs as the pages make them: the values of a run through the page's parameters
const pipelineOf = (Pipeline, params) => (values) => new Pipeline(params(values));
const generation = pipelineOf(GenerationPipeline, generationParams);
const detail = pipelineOf(DetailPipeline, detailParams);
const buildPrompt = (values) => generation(values).graph;
const buildUpscale = (values) => pipelineOf(UpscalePipeline, upscaleParams)(values).graph;
const buildDetail = (values) => detail(values).graph;
const buildInpaint = (values) => pipelineOf(InpaintPipeline, inpaintParams)(values).graph;
const buildFind = (values) => pipelineOf(FindPipeline, findParams)(values).graph;
const buildCaption = (values) => pipelineOf(CaptionPipeline, captionParams)(values).graph;
const depthGraph = (image, model, size, normalization) => new DepthPipeline({ image, model, resolution: size, normalization }).graph;

const settings = {
    prompt: 'p', negative: 'n', model: 'm',
    loras: [
        { name: 'a', strength: 0.8, clipStrength: 0.8, active: true },
        { name: 'off', strength: 1, clipStrength: 1, active: false },
    ],
    turbo: false, turboLora: 'turbo', turboStrength: 0.8, sampler: 'euler', scheduler: 'simple',
    ratio: '2:3', megapixels: 1, seed: 7, steps: 25, cfg: 4,
    controlOn: false, controlImage: { file: 'anima-studio/x.png', width: 1000, height: 500 }, controlMatch: true,
    controlModel: 'lllite', controlStrength: 0.85, controlStart: 0, controlEnd: 1,
};

test('matches the ResolutionSelector node', () => {
    assert.deepEqual(resolution('2:3', 1), [840, 1256]);
});

test('keeps of a LoRA what a picker needs', () => {
    const entry = toEntry({ name: 'anima/x', file: 'anima\\x.safetensors', strength: 0.6, clipStrength: 0.6, words: [], size: 3 });
    assert.deepEqual([entry.name, entry.strength, entry.active, entry.size], ['anima/x', 0.6, true, undefined]);
});

test('uses the LoRA node only when a LoRA is on', () => {
    const graph = buildPrompt(settings);
    assert.deepEqual([graph.loras.class_type, graph.loras.inputs.lora_name, graph.loras.inputs.strength_clip], ['LoraLoader', 'a', 0.8]);
    assert.ok(!('loras_2' in graph));
    const [on] = settings.loras;
    const two = buildPrompt({ ...settings, loras: [{ ...on, file: 'x\\a.safetensors' }, { ...on, name: 'b' }] });
    assert.equal(two.loras.inputs.lora_name, 'x\\a.safetensors');
    assert.deepEqual([two.loras_2.inputs.model, two.loras_2.inputs.clip, two.sampler.inputs.model], [['loras', 0], ['loras', 1], ['loras_2', 0]]);
    const bare = buildPrompt({ ...settings, loras: [] });
    assert.ok(!('loras' in bare));
    assert.deepEqual(bare.positive.inputs.clip, ['clip', 0]);
});

test('every link points at a node of the graph', () => {
    for (const turbo of [false, true]) {
        const graph = buildPrompt({ ...settings, turbo });
        for (const { inputs } of Object.values(graph)) {
            for (const value of Object.values(inputs)) {
                if (Array.isArray(value)) assert.ok(value[0] in graph);
            }
        }
    }
});

test('Turbo puts its LoRA between the loader and the sampler', () => {
    assert.deepEqual(buildPrompt(settings).sampler.inputs.model, ['loras', 0]);
    const graph = buildPrompt({ ...settings, turbo: true });
    assert.deepEqual(graph.sampler.inputs.model, ['turbo', 0]);
    assert.deepEqual(graph.turbo.inputs.model, ['loras', 0]);
});

test('takes a custom size in steps of 8', () => {
    assert.deepEqual(imageSize({ ratio: 'custom', width: 1001, height: 20 }), [1000, 64]);
});

test('finds Turbo LoRAs by their names', () => {
    const files = ['anima\\anima-turbo-lora.safetensors', 'anima\\Turbo-ANIMA-v4.safetensors', 'klein_Turbo.safetensors'];
    assert.deepEqual(turboFiles(files), files.slice(0, 2));
});

test('a trigger word is added once and removed on the next click', () => {
    assert.equal(toggleWord('a, ', 'x (y)'), 'a, x (y)');
    assert.equal(toggleWord('a, x (y)', 'x (y)'), 'a');
    assert.equal(toggleWord('a, X, b', 'x'), 'a, b');
    assert.equal(toggleWord('x, b', 'x'), 'b');
    assert.equal(toggleWord('a,\nx, b', 'x'), 'a,\n b');
    assert.equal(toggleWord('a, p, q, b', 'p, q,'), 'a, b');
    assert.ok(!hasWord('Kuchiki Rukia', 'Rukia'));
});

test('ControlNet goes between Turbo and the sampler and sets the proportions', () => {
    assert.ok(!('control' in buildPrompt(settings)));
    const graph = buildPrompt({ ...settings, turbo: true, controlOn: true });
    assert.deepEqual(graph.control.inputs.model, ['turbo', 0]);
    assert.deepEqual(graph.sampler.inputs.model, ['control', 0]);
    assert.deepEqual([graph.latent.inputs.width, graph.latent.inputs.height], resolution('2:1', 1));
    assert.equal(graph.control_scaled.inputs.width, graph.latent.inputs.width);
    const own = buildPrompt({ ...settings, controlOn: true, controlMatch: false });
    assert.deepEqual([own.latent.inputs.width, own.latent.inputs.height], [840, 1256]);
});

const upscaling = {
    ...settings, upscaleImage: { file: 'anima-studio/p.png', width: 840, height: 1256 }, upscaleFactor: 2,
    upscaleModel: '', upscaleRedraw: true, upscaleDenoise: 0.3, upscalePrompt: '',
};

test('enlarges in steps of 16 pixels', () => {
    assert.deepEqual(upscaledSize({ width: 840, height: 1256 }, 1.5), [1264, 1888]);
});

test('upscale redraws the enlarged picture with the page model and LoRAs', () => {
    const graph = buildUpscale(upscaling);
    assert.deepEqual([graph.scaled.inputs.width, graph.scaled.inputs.height], [1680, 2512]);
    assert.deepEqual(graph.encoded.inputs.pixels, ['scaled', 0]);
    assert.equal(graph.sampler.inputs.denoise, 0.3);
    assert.equal(graph.positive.inputs.text, 'p');
    assert.deepEqual(graph.sampler.inputs.model, ['loras', 0]);
    assert.ok(!('latent' in graph) && !('upscale_model' in graph));
    assert.equal(graph.sampler.inputs.steps, 25);
    assert.equal(buildUpscale({ ...upscaling, upscaleStepsOn: true, upscaleSteps: 8 }).sampler.inputs.steps, 8);
});

test('upscale without redrawing only resizes, through the upscale model if chosen', () => {
    const graph = buildUpscale({ ...upscaling, upscaleRedraw: false, upscaleModel: '4x.pth' });
    assert.deepEqual(Object.keys(graph), ['source', 'upscale_model', 'enlarged', 'scaled', 'save']);
    assert.deepEqual(graph.save.inputs.images, ['scaled', 0]);
    assert.equal(buildUpscale({ ...upscaling, upscalePrompt: ' own ' }).positive.inputs.text, 'own');
});

const detailing = {
    ...settings, detailImage: { file: 'anima-studio/p.png' }, finder: 'sam3.safetensors', detailFace: true,
    detailHand: false, detailOwn: '', detailDenoise: 0.4, detailThreshold: 0.5, detailPrompt: '',
};

test('names what the detector has to find', () => {
    assert.equal(detailTargets({ ...detailing, detailHand: true, detailOwn: ' eyes, ,feet' }),
        'face:6, hand:6, eyes:6, feet:6');
    assert.equal(detailTargets({ ...detailing, detailFace: false }), '');
});

test('detailer finds the places and redraws them with the page model', () => {
    const graph = buildDetail(detailing);
    assert.equal(graph.targets.inputs.text, 'face:6');
    assert.equal(graph.find.inputs.individual_masks, true);
    assert.deepEqual(graph.detail.inputs.model, ['loras', 0]);
    assert.deepEqual([graph.detail.inputs.denoise, graph.detail.inputs.steps], [0.4, 25]);
    assert.equal(buildDetail({ ...detailing, detailStepsOn: true, detailSteps: 8 }).detail.inputs.steps, 8);
    assert.deepEqual(graph.save.inputs.images, ['detail', 0]);
});

test('only finds the places, without the picture model', () => {
    const graph = buildFind(detailing);
    assert.deepEqual(Object.keys(graph), ['source', 'finder', 'targets', 'find', 'spots', 'overlay']);
    assert.deepEqual(graph.spots.inputs.masks, ['find', 0]);
});

test('gives each found place its own prompt, behind the quality tags', () => {
    const spots = [
        { box: [0, 0, 10, 10], prompt: ' red eyes ', skip: false },
        { box: [20, 0, 30, 10], prompt: '', skip: true },
    ];
    const found = { file: detailing.detailImage.file, spots };
    const graph = buildDetail({ ...detailing, prompt: 'masterpiece, 2girls', detailFound: found });
    assert.deepEqual(JSON.parse(graph.detail.inputs.spots).map((spot) => [spot.prompt, spot.skip]),
        [['masterpiece, red eyes', false], ['', true]]);
    assert.deepEqual(graph.detail.inputs.clip, ['loras', 1]);
    // Places of another picture are not used
    assert.ok(!('spots' in buildDetail({ ...detailing, detailFound: { ...found, file: 'other.png' } }).detail.inputs));
});

test('puts the style of the detailer before the text of every place', () => {
    const found = { file: detailing.detailImage.file, spots: [{ box: [0, 0, 10, 10], prompt: 'red eyes', skip: false }] };
    const styled = { ...detailing, prompt: '2girls', detailStyle: '@artist, ', detailFound: found };
    const graph = buildDetail(styled);
    assert.equal(graph.positive.inputs.text, '@artist, 2girls');
    assert.equal(JSON.parse(graph.detail.inputs.spots)[0].prompt, '@artist, red eyes');
    const auto = buildPrompt({ ...styled, autoDetail: true });
    assert.deepEqual([auto.positive.inputs.text, auto.detail_positive.inputs.text], ['2girls', '@artist, 2girls']);
    assert.deepEqual(auto.detail.inputs.positive, ['detail_positive', 0]);
});

test('keeps what was written for a place the next search finds again', () => {
    const before = [{ box: [0, 0, 100, 100], prompt: 'a', skip: true }];
    assert.deepEqual(carryOver([[200, 0, 300, 100], [2, 0, 100, 100]], before).map((spot) => [spot.prompt, spot.skip]),
        [['', false], ['a', true]]);
});

test('describes a picture with a tagger or with a vision model', () => {
    const picture = { captionImage: { file: 'anima-studio/p.png' }, captionThreshold: 0.35, tagger: 'wd', describer: 'qwen.safetensors' };
    const tags = buildCaption({ ...picture, captionMode: 'tags' });
    assert.deepEqual(Object.keys(tags), ['source', 'words', 'caption']);
    assert.equal(tags.words.inputs.model, 'wd');
    const text = buildCaption({ ...picture, captionMode: 'text' });
    assert.equal(text.words.class_type, 'TextGenerate');
    assert.deepEqual(text.caption.inputs.source, ['words', 0]);
});

test('puts a made prompt behind the quality tags, or after the whole prompt', () => {
    assert.equal(replacePrompt('masterpiece, best quality, score_7, 1girl, cafe, ', ' 1boy, park '),
        'masterpiece, best quality, score_7, 1boy, park');
    assert.equal(replacePrompt('masterpiece, ', 'a'), 'masterpiece, a');
    assert.equal(replacePrompt('1girl', 'a'), 'a');
    assert.equal(appendPrompt('1girl, ', 'park'), '1girl, park');
    assert.equal(appendPrompt('', 'park'), 'park');
});

test('the auto detailer works on the generated picture, without the control image', () => {
    const graph = buildPrompt({ ...detailing, autoDetail: true, controlOn: true });
    assert.deepEqual(graph.find.inputs.image, ['decode', 0]);
    assert.deepEqual(graph.detail.inputs.image, ['decode', 0]);
    assert.deepEqual(graph.detail.inputs.model, ['loras', 0]);
    assert.deepEqual(graph.sampler.inputs.model, ['control', 0]);
    assert.deepEqual(graph.save.inputs.images, ['detail', 0]);
    assert.deepEqual(buildPrompt({ ...detailing, autoDetail: false }).save.inputs.images, ['decode', 0]);
    assert.ok(!('detail' in buildPrompt({ ...detailing, autoDetail: true, finder: '' })));
});

test('makes greys of the colours', () => {
    const [white, red] = grayscale(Uint8ClampedArray.from([255, 255, 255, 255, 255, 0, 0, 255]));
    assert.ok(Math.abs(white - 1) < 1e-3 && Math.abs(red - 0.299) < 1e-3);
});

test('finds a thin line where dark meets light, and nothing on flat ground', () => {
    const gray = Float32Array.from({ length: 20 * 10 }, (_, i) => (i % 20 < 10 ? 0 : 1));
    const edges = canny(gray, 20, 10, 0.1, 0.25);
    const row = [...edges.slice(5 * 20, 6 * 20)];
    assert.equal(row.filter(Boolean).length, 1);
    assert.ok([9, 10].includes(row.indexOf(1)));
    assert.ok(canny(new Float32Array(200).fill(0.5), 20, 10, 0.1, 0.25).every((edge) => !edge));
});

test('ControlNet takes the prepared file when there is one', () => {
    const on = { ...settings, controlOn: true };
    assert.equal(buildPrompt(on).control_image.inputs.image, 'anima-studio/x.png');
    assert.equal(buildPrompt({ ...on, controlFile: 'anima-studio/g.png' }).control_image.inputs.image, 'anima-studio/g.png');
});

test('VACE weights guide through the conditioning and leave the model alone', () => {
    const graph = buildPrompt({ ...settings, controlOn: true, controlModel: 'anima-vace-depth.safetensors' });
    assert.equal(graph.control.class_type, 'ControlNetApplyAdvanced');
    assert.deepEqual(graph.sampler.inputs.positive, ['control', 0]);
    assert.deepEqual(graph.sampler.inputs.negative, ['control', 1]);
    assert.deepEqual(graph.sampler.inputs.model, ['loras', 0]);
    assert.deepEqual(buildPrompt(settings).sampler.inputs.positive, ['positive', 0]);
    const depth = depthGraph('f.png', 'da3', 756, 'v2_style');
    assert.deepEqual([depth.geometry.inputs.mode, depth.geometry.inputs.resolution], ['mono', 756]);
    assert.equal(depth.render.inputs['output.normalization'], 'v2_style');
});

test('removes the far part of a depth map and blurs its outline', () => {
    const map = Float32Array.from({ length: 20 * 10 }, (_, i) => (i % 20 < 10 ? 0.2 : 0.8));
    const cut = shapeDepth(map, 20, 10, 0.5, 0);
    assert.deepEqual([cut[0], cut[19]], [0, map[19]]);
    const soft = shapeDepth(map, 20, 10, 0.5, 2);
    assert.ok(soft[9] > 0.2 && soft[10] < 0.6 && Math.abs(soft[19] - 0.8) < 1e-3 && soft[0] === 0);
});

test('keeps a depth map under the name of its picture and size', () => {
    assert.equal(depthFileName('a (1).png', 840, 1256, { resolution: 756, normalization: 'min_max' }),
        'depthmap-a (1)-840x1256-min_max-756.png');
});

// A PNG with the given tEXt chunks; the reader does not check the sums
function png(texts) {
    const chunks = Object.entries(texts).map(([key, value]) => {
        const data = Buffer.from(`${key}\0${value}`, 'latin1');
        const head = Buffer.alloc(8);
        head.writeUInt32BE(data.length);
        head.write('tEXt', 4);
        return Buffer.concat([head, data, Buffer.alloc(4)]);
    });
    return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks])).buffer;
}

test('reads the texts of a PNG and nothing of another file', () => {
    assert.deepEqual(pngTexts(png({ a: 'one', b: 'two' })), { a: 'one', b: 'two' });
    assert.deepEqual(pngTexts(new ArrayBuffer(20)), {});
});

test('reads the settings back from the graph the studio queued', () => {
    const graph = buildPrompt({ ...settings, turbo: true, ratio: '1:1', seed: 5 });
    const { from, settings: found } = readSettings({ prompt: JSON.stringify(graph) });
    assert.equal(from, 'ComfyUI');
    assert.deepEqual([found.prompt, found.negative, found.seed, found.model], ['p', 'n', 5, 'm']);
    assert.deepEqual([found.turbo, found.turboLora, found.width, found.height], [true, 'turbo', 1024, 1024]);
    assert.deepEqual(found.loras, [{ name: 'a', strength: 0.8, clipStrength: 0.8, active: true }]);
});

test('prefers the settings of the studio and reads the text of A1111', () => {
    const own = readSettings({ anima_studio: '{"prompt":"x","seed":1}', prompt: '{}' });
    assert.deepEqual([own.from, own.settings.prompt], ['Anima Studio', 'x']);
    const { settings: found } = readSettings({ parameters: 'a, b\nNegative prompt: c\nSteps: 20, Sampler: Euler a, CFG scale: 7, Seed: 3, Size: 512x768' });
    assert.deepEqual(found, { prompt: 'a, b', negative: 'c', seed: 3, steps: 20, cfg: 7, ratio: 'custom', width: 512, height: 768 });
    assert.equal(readSettings({ comment: 'hello' }), null);
});

test('takes the settings of a picture from the file, then from the old history', () => {
    const kept = new Map([['/view?filename=a.png&subfolder=&type=output', { prompt: 'kept' }]]);
    const own = toPicture({ name: 'a.png', mtime: 2.4, favorite: false, texts: { anima_studio: '{"prompt":"own"}' } }, kept);
    assert.deepEqual([own.settings.prompt, own.url], ['own', '/view?filename=a.png&subfolder=&type=output&v=2']);
    assert.equal(toPicture({ name: 'a.png', mtime: 1, texts: {} }, kept).settings.prompt, 'kept');
    assert.deepEqual(toPicture({ name: 'x/b.png', mtime: 1, texts: {} }).settings, {});
});

test('offers tags for what is being typed', () => {
    assert.deepEqual(fragmentAt('1girl,  long ha\nsmile', 15), { start: 8, text: 'long ha' });
    const tags = [['long hair', 9, 0], ['smile', 8, 0], ['very long hair', 5, 0], ['long sleeves', 4, 0]];
    assert.deepEqual(suggest(tags, 'long_').map(([name]) => name), ['long hair', 'long sleeves', 'very long hair']);
    assert.deepEqual([suggest(tags, 'l'), suggest(tags, '@lo'), suggest(tags, 'smile')], [[], [], []]);
    assert.equal(asWritten('saber (fate)'), 'saber \\(fate\\)');
});

test('makes the variants of a grid out of what is written', () => {
    assert.deepEqual(parseValues(' 0,6 0.8; 1, 2 '), [0.6, 0.8, 1, 2]);
    assert.equal(parseValues('3 x'), null);
    const base = { seed: 10, loras: settings.loras };
    assert.deepEqual(variants('cfg', '3 5', base).map((one) => one.patch), [{ cfg: 3 }, { cfg: 5 }]);
    assert.deepEqual(variants('seed', '3', base).map((one) => one.patch.seed), [10, 11, 12]);
    const [first] = variants('lora:a', '0.5', base);
    assert.deepEqual([first.label, first.patch.loras[0].strength, first.patch.loras[1].strength], ['a: 0.5', 0.5, 1]);
    assert.equal(typeof variants('seed', '1', base), 'string');
    assert.equal(typeof variants('cfg', '', base), 'string');
    assert.deepEqual(gridParams({ loras: settings.loras, turbo: false }).map(([value]) => value), ['cfg', 'steps', 'seed', 'sampler', 'scheduler', 'lora:a']);
    const lists = { ...base, samplers: ['euler', 'er_sde'], schedulers: ['simple', 'beta'] };
    assert.deepEqual(variants('sampler', 'euler, er_sde', lists).map((one) => one.patch), [{ sampler: 'euler' }, { sampler: 'er_sde' }]);
    assert.deepEqual(variants('scheduler', 'beta', lists).map((one) => one.patch), [{ scheduler: 'beta' }]);
    // A name ComfyUI does not know would fail the run
    assert.equal(typeof variants('sampler', 'euler beta', lists), 'string');
});

// A JPEG with a UserComment in big-endian UTF-16, as piexif writes it
function jpeg(comment) {
    const text = Buffer.concat([Buffer.from('UNICODE\0'), Buffer.from(comment, 'utf16le').swap16()]);
    const entry = (id, type, length, value) => {
        const bytes = Buffer.alloc(12);
        bytes.writeUInt16BE(id);
        bytes.writeUInt16BE(type, 2);
        bytes.writeUInt32BE(length, 4);
        bytes.writeUInt32BE(value, 8);
        return bytes;
    };
    const one = (item) => Buffer.concat([Buffer.from([0, 1]), item, Buffer.alloc(4)]);
    // The header, IFD0 pointing at the Exif directory, that one at the text
    const exif = Buffer.concat([Buffer.from('MM\0*\0\0\0\x08'), one(entry(0x8769, 4, 1, 26)), one(entry(0x9286, 7, text.length, 44)), text]);
    const body = Buffer.concat([Buffer.from('Exif\0\0'), exif]);
    const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(body.length + 2, 4);
    return new Uint8Array(Buffer.concat([head, body, Buffer.from([0xff, 0xd9])])).buffer;
}

test('reads the prompt from the Exif of a JPEG', () => {
    const texts = pictureTexts(jpeg('girl, дождь <lora:x:0.8>, night\nSteps: 30, CFG scale: 6'));
    assert.deepEqual(readSettings(texts), { from: 'A1111', settings: { prompt: 'girl, дождь , night', negative: '', steps: 30, cfg: 6 } });
    assert.equal(readSettings(pictureTexts(jpeg('just a prompt'))).settings.prompt, 'just a prompt');
});

test('reads the prompts of NovelAI, InvokeAI and SwarmUI', () => {
    const novel = readSettings({ Description: 'p', Comment: '{"uc":"n","scale":5,"seed":2}' });
    assert.deepEqual([novel.from, novel.settings], ['NovelAI', { prompt: 'p', negative: 'n', seed: 2, cfg: 5 }]);
    assert.equal(readSettings({ invokeai_metadata: '{"positive_prompt":"i"}' }).settings.prompt, 'i');
    assert.equal(readSettings({ parameters: '{"sui_image_params":{"prompt":"s"}}' }).settings.prompt, 's');
    assert.equal(readSettings({ Comment: 'a note' }), null);
});

test('finds the prompt of a graph with custom sampling and joined strings', () => {
    const graph = {
        1: { class_type: 'StringConcatenate', inputs: { string_a: 'a', string_b: ['2', 0], delimiter: ' ' } },
        2: { class_type: 'PrimitiveString', inputs: { value: 'b' } },
        3: { class_type: 'CLIPTextEncode', inputs: { text: ['1', 0] } },
        4: { class_type: 'BasicGuider', inputs: { conditioning: ['3', 0] } },
    };
    assert.equal(readSettings({ prompt: JSON.stringify(graph) }).settings.prompt, 'a b');
});

test('inpaints what was painted with the node of the detailer', () => {
    const painted = {
        ...detailing, prompt: 'masterpiece, 1girl', inpaintPrompt: 'red ribbon', inpaintDenoise: 0.8, inpaintContext: 3,
        inpaintImage: { file: 'anima-studio/p.png' }, inpaintMask: 'anima-studio/m.png',
    };
    const graph = buildInpaint(painted);
    assert.equal(graph.positive.inputs.text, 'masterpiece, red ribbon');
    assert.deepEqual([graph.painted.inputs.image, graph.inpaint.inputs.masks], ['anima-studio/m.png', ['mask', 0]]);
    assert.deepEqual([graph.inpaint.inputs.denoise, graph.inpaint.inputs.context], [0.8, 3]);
    assert.deepEqual(graph.save.inputs.images, ['inpaint', 0]);
    assert.equal(buildInpaint({ ...painted, inpaintPrompt: ' ' }).positive.inputs.text, 'masterpiece, 1girl');
    const guided = { ...painted, inpaintWeights: 'inp.safetensors' };
    assert.equal(buildInpaint({ ...guided, inpaintGuide: true }).inpaint.inputs.inpaint_weights, 'inp.safetensors');
    assert.equal(buildInpaint({ ...guided, inpaintGuide: false }).inpaint.inputs.inpaint_weights, '');
});

test('keeps a sketch apart from the mask, with the eraser on both', () => {
    const strokes = [{ color: '#f00' }, {}, { erase: true }];
    assert.deepEqual(sketchStrokes(strokes), [strokes[0], strokes[2]]);
    assert.deepEqual(markStrokes(strokes), [strokes[1], strokes[2]]);
    assert.deepEqual([hasSketch(strokes), hasSketch(strokes.slice(1))], [true, false]);
    const painted = { ...detailing, inpaintPrompt: '', inpaintImage: { file: 'a.png' }, inpaintSketch: 's.png' };
    assert.equal(buildInpaint(painted).source.inputs.image, 's.png');
});

test('enlarges a generated picture, redrawing it without the control image', () => {
    const all = {
        ...detailing, autoUpscale: true, upscaleFactor: 2, upscaleModel: '', upscaleRedraw: true, upscaleDenoise: 0.3,
        upscalePrompt: '', upscaleStepsOn: false, controlOn: true,
    };
    const graph = buildPrompt({ ...all, ratio: '1:1', megapixels: 1 });
    assert.deepEqual([graph.scaled.inputs.image, graph.scaled.inputs.width], [['decode', 0], 2 * graph.latent.inputs.width]);
    assert.deepEqual([graph.upscale_sampler.inputs.model, graph.upscale_sampler.inputs.positive], [['loras', 0], ['positive', 0]]);
    assert.deepEqual(graph.save.inputs.images, ['upscale_decode', 0]);
    assert.equal(buildPrompt({ ...all, upscalePrompt: 'sharp' }).upscale_sampler.inputs.positive[0], 'upscale_positive');
    const after = buildPrompt({ ...all, autoDetail: true, upscaleRedraw: false });
    assert.deepEqual([after.scaled.inputs.image, after.save.inputs.images], [['detail', 0], ['scaled', 0]]);
});

test('keeps in a preset how a picture is made, not which one', () => {
    const preset = presetOf({ prompt: 'p', steps: 8, seed: 5, controlOn: true });
    assert.deepEqual([preset.prompt, preset.steps, 'seed' in preset, 'controlOn' in preset], ['p', 8, false, false]);
});

test('lists the runs of the page in the order ComfyUI takes them', () => {
    const queue = { queue_running: [[1, 'a']], queue_pending: [[3, 'c'], [2, 'b'], [4, 'x']] };
    const { rows, others } = queueRows(queue, { a: { kind: 'k' }, b: {}, c: {} });
    assert.deepEqual(rows.map((row) => [row.id, row.active]), [['a', true], ['b', false], ['c', false]]);
    assert.equal(others, 1);
    assert.deepEqual([InpaintPipeline.kind, FindPipeline.kind], ['Инпейнт', 'Поиск мест']);
});

test('gives a place of the detailer its own strength', () => {
    const spots = [{ box: [0, 0, 1, 1], prompt: '', skip: false, denoise: '0.7' }, { box: [2, 0, 3, 1], prompt: '', skip: false, denoise: '' }];
    const graph = buildDetail({ ...detailing, detailFound: { file: detailing.detailImage.file, spots } });
    assert.deepEqual(JSON.parse(graph.detail.inputs.spots).map((spot) => spot.denoise), [0.7, undefined]);
    assert.deepEqual([blurOf({ size: 100 }), blurOf({ size: 100, soft: 1 })], [0, 25]);
});

test('tells what a prompt is about without its quality tags', () => {
    assert.equal(mainText('masterpiece, best quality, score_7, 1girl, , red hair,'), '1girl, red hair');
    assert.equal(mainText(undefined), '');
});

test('names the stages of a run by the nodes of its graph', () => {
    const all = {
        ...detailing, autoDetail: true, autoUpscale: true, upscaleFactor: 2, upscaleModel: '', upscaleRedraw: true,
        upscaleDenoise: 0.3, upscalePrompt: '', upscaleStepsOn: false,
    };
    const { stages } = generation(all);
    assert.deepEqual(stages.names, ['Генерация', 'Детейлер', 'Апскейл']);
    assert.deepEqual(['sampler', 'detail', 'upscale_sampler', 'finder'].map((id) => stages.of[id]), [0, 1, 2, undefined]);
    assert.equal(generation({ ...all, autoDetail: false, autoUpscale: false }).stages, null);
    assert.deepEqual(detail(detailing).stages.names, ['Поиск мест', 'Перерисовка']);
});

test('fills templates from lists and variants, the same way for the same seed', () => {
    const lists = { 'Female  Character': '# note\nrem\n\nram', eyes: '{red|blue} eyes' };
    const text = '{female character}, {female character}, {eyes}, {nobody}';
    const filled = expander(lists, 7)(text);
    assert.equal(filled, expander(lists, 7)(text));
    const [first, second, eyes, unknown] = filled.split(', ');
    assert.deepEqual([first, second].sort(), ['ram', 'rem']);
    assert.match(eyes, /^(red|blue) eyes$/);
    assert.equal(unknown, '{nobody}');
    assert.equal(expander({ a: '{a} x' }, 1)('{a}').includes('{a}'), true);
});

test('draws different lines for different seeds', () => {
    const seen = new Set(Array.from({ length: 40 }, (_, seed) => expander({}, seed)('{a|b|c}')));
    assert.deepEqual([...seen].sort(), ['a', 'b', 'c']);
});

test('names the lists that a prompt lacks, also those asked for inside lines', () => {
    assert.deepEqual(missingLists(['{a|{ghost}}, {girl}, {empty}'], { girl: 'x, {hat}', empty: '# none' }).sort(),
        ['empty', 'ghost', 'hat']);
    assert.deepEqual(missingLists(['{a}'], { a: '{a}' }), []);
});

test('starts with lists that ask for nothing missing', () => {
    assert.deepEqual(missingLists(Object.keys(STARTER_LISTS).map((name) => `{${name}}`), STARTER_LISTS), []);
});

test('fills every prompt of a run', () => {
    const filled = expandSettings({
        prompt: '{x|x}', negative: '', detailStyle: '{y|y}', detailPrompt: '', inpaintPrompt: '', upscalePrompt: '',
        detailFound: { file: 'a', spots: [{ prompt: '{z|z}' }] }, seed: 3,
    }, {}, 3);
    assert.deepEqual([filled.prompt, filled.detailStyle, filled.detailFound.spots[0].prompt, filled.seed], ['x', 'y', 'z', 3]);
});

test('sees a list name being typed after a brace', () => {
    assert.deepEqual(listAt('1girl, {fem', 11), { start: 8, text: 'fem' });
    assert.deepEqual(listAt('1girl, {>fem', 12), { start: 9, text: 'fem' });
    assert.equal(listAt('{a}, red', 8), null);
});

test('offers the lists that begin with the typed letters first', () => {
    assert.deepEqual(suggestLists(['female character', 'hair', 'pose'], 'ha'), ['hair', 'female character']);
});

test('picks one of several lists written in double braces', () => {
    const lists = { a: 'first', b: 'second' };
    assert.deepEqual(missingLists(['{{a|b}}'], lists), []);
    assert.deepEqual(missingLists(['{{a|c}}'], lists), ['c']);
    assert.match(expander(lists, 4)('{{a|b}}'), /^(first|second)$/);
});

test('puts each line of a page of a list into the prompt of the check', () => {
    assert.equal(checkPrompt('a, {line}, b', 'x'), 'a, x, b');
    assert.equal(checkPrompt('a, b,', 'x'), 'a, b, x');
    const page = checkPage('# note\none\ntwo {c|c}\nthree', '{line}, {d|d}', {}, { from: 1, size: 2, seed: 5 });
    assert.deepEqual(page, [{ line: 'two {c|c}', prompt: 'two c, d' }, { line: 'three', prompt: 'three, d' }]);
});

test('keeps the prompts as written only where filling changed them', () => {
    assert.deepEqual(templateOf({ prompt: '{a}', negative: 'x' }, { prompt: 'b', negative: 'x' }), { prompt: '{a}' });
    assert.equal(templateOf({ prompt: 'a' }, { prompt: 'a' }), null);
});

test('plans a row of pictures for each LoRA, by weights and prompts', () => {
    const lora = { name: 'a', strength: 0.9, words: ['trigger'] };
    const base = { loras: [lora], prompt: 'main', prompts: '', weights: '', words: true, baseline: true, own: {} };
    assert.deepEqual(labPlan(base).map((row) => row.cells.map((cell) => [cell.prompt, cell.weight])),
        [[['main', undefined]], [['main, trigger', 0.9]]]);
    const rows = labPlan({ ...base, prompts: 'one\n\ntwo', weights: '0.5 1', words: false, baseline: false });
    assert.deepEqual(rows[0].cells.map((cell) => [cell.prompt, cell.number, cell.loras[0].strength]),
        [['one', 1, 0.5], ['one', 1, 1], ['two', 2, 0.5], ['two', 2, 1]]);
    assert.deepEqual(labPlan({ ...base, weights: '0.5', own: { a: { weights: '0.2', word: '' } }, baseline: false })[0]
        .cells.map((cell) => [cell.prompt, cell.weight]), [['main', 0.2]]);
    assert.equal(typeof labPlan({ ...base, weights: 'much' }), 'string');
    assert.deepEqual(labPlan({ ...base, loras: [] }), []);
});

test('puts the own words of a LoRA before every prompt of its row only', () => {
    const lora = { name: 'a', strength: 1, words: ['trigger'] };
    const rows = labPlan({ loras: [lora], prompt: 'main', prompts: '', weights: '', words: true, baseline: true, own: { a: { before: 'oil style, ' } } });
    assert.deepEqual(rows.map((row) => row.cells[0].prompt), ['main', 'oil style, main, trigger']);
});

test('writes into the lists file only what was changed here', () => {
    const file = { a: 'from another tab', b: 'old', c: 'gone' };
    assert.deepEqual(withChanges(file, new Map([['b', 'new'], ['c', null], ['d', '']])), { a: 'from another tab', b: 'new', d: '' });
});

test('takes from a picture only settings of a known name and kind', () => {
    const defaults = { prompt: '', steps: 1, open: {}, loras: [], image: null };
    assert.deepEqual(knownSettings({ prompt: 'x', steps: NaN, open: null, loras: {}, image: { file: 'a' }, other: 1 }, defaults),
        { prompt: 'x', image: { file: 'a' } });
});

test('keeps with a picture only the settings of what ran', () => {
    const values = { prompt: 'a {x}', negative: '', loras: [], autoDetail: false, autoUpscale: true };
    const from = { ...values, prompt: 'a cat', upscaleFactor: 2, detailDenoise: 0.4 };
    const made = snapshotOf(values, { steps: 9, cfg: 1, turboStrength: 1 }, 7, from);
    assert.deepEqual([made.prompt, made.template.prompt, made.steps, made.seed], ['a cat', 'a {x}', 9, 7]);
    assert.equal(made.upscaleFactor, 2);
    assert.equal('detailDenoise' in made, false);
});

test('loads the text encoder and the VAE the settings name, or the ones of Anima', () => {
    const loaders = (values) => {
        const { clip, vae } = buildPrompt({ ...settings, ...values });
        return [clip.inputs.clip_name, vae.inputs.vae_name];
    };
    assert.deepEqual(loaders({ clipModel: '', vaeModel: '' }), ['qwen_3_06b_base.safetensors', 'qwen_image_vae.safetensors']);
    assert.deepEqual(loaders({ clipModel: 'mine.safetensors', vaeModel: 'my-vae.safetensors' }), ['mine.safetensors', 'my-vae.safetensors']);
});

test('deals every variant once before any of them comes again', () => {
    const deck = {};
    const got = Array.from({ length: 30 }, (_, seed) => expander({}, seed, deck)('{a|b|c}'));
    for (let at = 0; at < 30; at += 3) assert.deepEqual(got.slice(at, at + 3).sort(), ['a', 'b', 'c']);
    // Not twice in a row where one deck ends and the next begins
    got.forEach((pick, index) => assert.notEqual(pick, got[index - 1]));
});

test('deals the lines of a list, two different ones for a list named twice', () => {
    const deck = {};
    const lists = { name: 'one\ntwo\nthree\nfour' };
    const runs = [1, 2].map((seed) => expander(lists, seed, deck)('{name} {name}').split(' '));
    assert.equal(new Set(runs.flat()).size, 4);
});

test('keeps a deck for each prompt field', () => {
    const decks = {};
    const settings = { prompt: '{a|b}', upscalePrompt: '{a|b}' };
    const [first, second] = [1, 2].map((seed) => expandSettings(settings, {}, seed, decks));
    assert.notEqual(first.prompt, second.prompt);
    assert.notEqual(first.upscalePrompt, second.upscalePrompt);
});

test('picks without a deck as it always did for a seed', () => {
    const once = expander({}, 7)('{a|b|c} {d|e|f}');
    assert.equal(expander({}, 7)('{a|b|c} {d|e|f}'), once);
});

test('leaves a choice between ten or more to chance', () => {
    const deck = {};
    expander({ ten: Array.from({ length: 10 }, (_, index) => `v${index}`).join('\n') }, 1, deck)('{ten} {a|b|c}');
    assert.deepEqual(Object.keys(deck), ['a|b|c']);
});

test('gives a loader the name ComfyUI lists the file by', () => {
    const graph = {
        clip: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen.safetensors' } },
        vae: { class_type: 'VAELoader', inputs: { vae_name: 'vae.safetensors' } },
    };
    locateLoaders(graph, { clipFiles: ['anima\\qwen.safetensors'], vaeFiles: ['vae.safetensors', 'old/vae.safetensors'] });
    assert.deepEqual([graph.clip.inputs.clip_name, graph.vae.inputs.vae_name], ['anima\\qwen.safetensors', 'vae.safetensors']);
});

test('takes the lines of a list in order, one for each run', () => {
    const lists = { Scenes: 'cafe\n# a note\n\npark\nbeach' };
    const order = { at: {}, moves: ['prompt', 'regions'] };
    const settings = { prompt: '1girl, {>scenes}', negative: '', i2iPrompt: '{> Scenes}', regions: [{ text: '{>scenes} at night' }] };
    const runs = Array.from({ length: 4 }, (_, seed) => expandSettings(settings, lists, seed, {}, order));
    assert.deepEqual(runs.map((run) => run.prompt), ['1girl, cafe', '1girl, park', '1girl, beach', '1girl, cafe']);
    // Every place of a run gets the same line, and the list moves on once
    assert.deepEqual(runs.map((run) => run.regions[0].text), ['cafe at night', 'park at night', 'beach at night', 'cafe at night']);
    assert.equal(runs[1].i2iPrompt, 'park');
    assert.deepEqual(order.at, { scenes: 1 });
});

test('leaves a list in order where it is for fields that do not move it', () => {
    const lists = { scenes: 'cafe\npark' };
    const order = { at: { scenes: 1 }, moves: ['prompt'] };
    const filled = expandSettings({ prompt: '1girl', inpaintPrompt: '{>scenes}' }, lists, 1, undefined, order);
    assert.equal(filled.inpaintPrompt, 'park');
    assert.deepEqual(order.at, { scenes: 1 });
    // A position from a longer list starts over
    assert.equal(expandSettings({ prompt: '{>scenes}' }, lists, 1, undefined, { at: { scenes: 4 } }).prompt, 'cafe');
});

test('fills the templates of a scene and of everything that stands in it', () => {
    const lists = { scenes: 'cafe\npark', hair: 'red hair' };
    const order = { at: {}, moves: ['sceneCommon', 'sceneItems'] };
    const items = [{ kind: 'figure', text: '1girl, {hair}', action: '{>scenes} pose' }, { kind: 'box', text: '{>scenes} bench' }];
    const settings = { prompt: '', negative: '', sceneCommon: '{>scenes}, {day|day}', sceneItems: items };
    const [first, second] = [1, 2].map((seed) => expandSettings(settings, lists, seed, undefined, order));
    assert.equal(first.sceneCommon, 'cafe, day');
    assert.deepEqual(first.sceneItems.map((item) => item.text), ['1girl, red hair', 'cafe bench']);
    assert.equal(first.sceneItems[0].action, 'cafe pose');
    // The list moves on once for a run, and what is kept stays as written
    assert.equal(second.sceneCommon, 'park, day');
    assert.equal(items[0].text, '1girl, {hair}');
    assert.equal(first.sceneItems[0].kind, 'figure');
});

test('knows which lists are asked for in order', () => {
    assert.deepEqual(orderedIn(['{>Scenes}, {hair}', '{> scenes } {>pose}', undefined]), ['scenes', 'pose']);
    assert.deepEqual(missingLists(['{>scenes} {>nothing}'], { scenes: 'cafe' }), ['nothing']);
});


test('the inpaint takes a size and the sight of the whole picture only when they are chosen', () => {
    const values = { ...DEFAULTS, prompt: 'a cafe', negative: '', loras: [], inpaintImage: { file: 'a.png' }, inpaintMask: 'm.png' };
    const plain = buildInpaint(values).inpaint.inputs;
    assert.deepEqual([plain.whole, plain.exact_size], [undefined, undefined]);
    const chosen = buildInpaint({ ...values, inpaintWhole: true, inpaintSize: 1536 }).inpaint.inputs;
    assert.deepEqual([chosen.whole, chosen.exact_size], [true, 1536]);
});
