import { WordMaskPipeline } from '../web/pipelines/rework.js';
import { i2iParams } from '../web/pages/i2i.js';
import { I2iPipeline } from '../web/pipelines/rework.js';
import { server } from './browser.js';
import { fakeStudio } from './studio.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { counted } from '../web/pages/detail.js';
import { drawStrokes } from '../web/blocks/paint.js';
import { growFor, grown, keptPart } from '../web/data/outpaint.js';
import { CanvasPage, canvasParams } from '../web/pages/canvas.js';

const picture = { file: 'anima-studio/p.png', width: 832, height: 1216 };
const values = {
    prompt: 'masterpiece, 1girl', negative: '', model: 'm', loras: [], canvasImage: picture, canvasPrompt: '',
    canvasMask: 'anima-studio/mask.png', canvasSketch: '', canvasWeights: 'w.safetensors', canvasGuide: true,
    canvasDenoise: 0.75, canvasRectDenoise: 0.45, canvasI2iDenoise: 0.35, canvasContext: 2, canvasI2iFactor: 2,
    canvasUpscaleModel: 'x4.pth', steps: 25, cfg: 4,
};

const page = (settings = {}) => {
    const studio = fakeStudio({ ...structuredClone(values), ...settings });
    const made = new CanvasPage(studio);
    return { studio, made, kept: studio.values };
};

test('redraws the painted place of the canvas with the strength of its tool', () => {
    const mask = canvasParams({ ...values, canvasTool: 'mask', canvasPrompt: 'closed eyes' });
    assert.deepEqual([mask.image, mask.mask, mask.denoise, mask.weights], [picture.file, values.canvasMask, 0.75, 'w.safetensors']);
    assert.equal(mask.run.prompt, 'masterpiece, closed eyes');
    const rect = canvasParams({ ...values, canvasTool: 'rect', canvasGuide: false, canvasSketch: 'anima-studio/s.png' });
    assert.deepEqual([rect.image, rect.denoise, rect.weights], ['anima-studio/s.png', 0.45, '']);
});

test('redraws the whole picture larger or at its own size', () => {
    const whole = canvasParams({ ...values, canvasTool: 'whole' });
    assert.deepEqual(whole.upscale.size, [1664, 2432]);
    assert.deepEqual([whole.upscale.model, whole.upscale.redraw, whole.upscale.denoise], ['x4.pth', true, 0.35]);
});

test('draws a rectangle of the mask from any two corners', () => {
    const filled = [];
    const context = { beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillRect: (...box) => filled.push(box) };
    drawStrokes(context, [{ size: 10, rect: true, points: [[50, 80], [20, 30]] }], () => '#fff');
    assert.deepEqual(filled, [[20, 30, 30, 50]]);
});

test('keeps a variant of the step it was made from and drops the others', () => {
    const { made, kept } = page();
    const output = { filename: 'a.png', subfolder: '', type: 'temp' };
    made.arrived({ canvas: { base: 'anima-studio/other.png', tool: 'mask' } }, output);
    assert.deepEqual(kept.canvasVariants, []);
    made.arrived({ canvas: { base: picture.file, tool: 'mask' }, prompt: 'x' }, output);
    assert.equal(kept.canvasVariants.length, 1);
    assert.match(kept.canvasVariants[0].url, /type=temp/);
    // Each further one is shown as it comes
    made.arrived({ canvas: { base: picture.file, tool: 'mask' }, prompt: 'y' }, output);
    assert.equal(kept.canvasPicked, 1);
});

test('makes a kept variant the next step, in a straight history', async () => {
    globalThis.createImageBitmap = async () => ({ width: 1664, height: 2432 });
    server({ '/view': () => [200, new Blob()], '/upload/image': () => [200, { name: 'canvas.png', subfolder: 'anima-studio' }] });
    const first = { ...picture, tool: 'original' };
    const gone = { file: 'anima-studio/gone.png', width: 1, height: 1, tool: 'mask' };
    const { made, kept } = page({
        canvasSteps: [first, gone], canvasAt: 0, canvasStrokes: [{ points: [] }],
        canvasVariants: [{ url: '/view?x', tool: 'whole', prompt: 'p' }], canvasPicked: 0,
    });
    await made.accept();
    assert.deepEqual(kept.canvasSteps.map((step) => step.tool), ['original', 'whole']);
    assert.deepEqual(kept.canvasImage, { file: 'anima-studio/canvas.png', width: 1664, height: 2432 });
    assert.deepEqual([kept.canvasAt, kept.canvasVariants, kept.canvasStrokes], [1, [], []]);
});

test('starts a history of its own for a picture from outside, and walks it back', () => {
    const { made, kept } = page();
    made.pictureChanged(picture);
    assert.deepEqual(kept.canvasSteps, [{ ...picture, tool: 'original' }]);
    kept.canvasSteps.push({ ...picture, file: 'anima-studio/2.png', tool: 'mask' });
    made.goTo(1);
    assert.equal(kept.canvasImage.file, 'anima-studio/2.png');
    made.goTo(0);
    assert.equal(kept.canvasImage.file, picture.file);
    made.pictureChanged(null);
    assert.deepEqual([kept.canvasSteps, kept.canvasImage], [[], null]);
});

test('keeps the strokes with the step they were painted on', async () => {
    globalThis.createImageBitmap = async () => ({ width: 832, height: 1216 });
    server({ '/view': () => [200, new Blob()], '/upload/image': () => [200, { name: 'canvas.png', subfolder: 'anima-studio' }] });
    const drawn = { size: 8, color: '#ee3b3b', points: [[1, 2]] };
    const { made, kept } = page({
        canvasSteps: [{ ...picture, tool: 'original' }], canvasAt: 0, canvasStrokes: [drawn],
        canvasVariants: [{ url: '/view?x', tool: 'sketch', prompt: 'p' }], canvasPicked: 0,
    });
    await made.accept();
    assert.deepEqual(kept.canvasStrokes, []);
    made.goTo(0);
    assert.deepEqual(kept.canvasStrokes, [drawn]);
    made.goTo(1);
    assert.deepEqual(kept.canvasStrokes, []);
});

test('brings a closed work back with its strokes as they were left, not twice', () => {
    const old = { size: 8, points: [[1, 2]] };
    const last = { size: 8, points: [[3, 4]] };
    const steps = [{ ...picture, tool: 'original', strokes: [old] }];
    const { made, kept } = page({ canvasSteps: steps, canvasAt: 0, canvasStrokes: [old, last], canvasClosed: [] });
    made.pictureChanged(null);
    made.reopen(0);
    assert.deepEqual(kept.canvasStrokes, [old, last]);
});

test('only previews what a run of the canvas draws', () => {
    const { made } = page();
    const graph = made.build(canvasParams({ ...values, canvasTool: 'mask' })).graph;
    assert.equal(graph.save.class_type, 'PreviewImage');
    assert.equal(made.build(canvasParams({ ...values, canvasTool: 'whole' })).graph.save.class_type, 'PreviewImage');
});

test('saves a step to the gallery as it is', async () => {
    const { studio, made } = page({ canvasSteps: [{ ...picture, tool: 'original', prompt: 'kept prompt' }], canvasAt: 0 });
    await made.keepInGallery();
    const [{ pipeline, snapshot }] = studio.sent;
    assert.equal(pipeline.graph.save.class_type, 'SaveImage');
    assert.equal(pipeline.graph.source.inputs.image, picture.file);
    assert.deepEqual([snapshot.prompt, snapshot.source], ['kept prompt', picture.file]);
});

test('adds to two sides what brings the picture to a ratio', () => {
    const square = growFor(picture, '1:1');
    assert.deepEqual(square, { left: 192, top: 0, right: 192, bottom: 0 });
    assert.deepEqual(grown(picture, square), { width: 1216, height: 1216 });
    assert.deepEqual(growFor({ width: 1216, height: 832 }, '1:1'), { left: 0, top: 192, right: 0, bottom: 192 });
    assert.deepEqual(growFor(picture, ''), { left: 0, top: 0, right: 0, bottom: 0 });
});

test('keeps the old picture but for a seam along the sides that grow', () => {
    assert.deepEqual(keptPart(picture, { left: 64, top: 0, right: 0, bottom: 0 }), [89, 0, 807, 1216]);
});

test('draws the new fields of an extended picture at the strength of the tool', () => {
    const params = canvasParams({ ...values, canvasTool: 'extend', canvasExtendDenoise: 1, canvasSketch: 'anima-studio/grown.png' });
    assert.deepEqual([params.image, params.denoise], ['anima-studio/grown.png', 1]);
    const { made, kept } = page({ canvasTool: 'extend', canvasGrow: { left: 64, top: 0, right: 64, bottom: 0 } });
    made.arrived({ canvas: made.marks().canvas }, { filename: 'a.png', subfolder: '', type: 'temp' });
    assert.deepEqual([kept.canvasVariants[0].width, kept.canvasVariants[0].height], [960, 1216]);
});

test('redraws the places of the canvas with its own targets and strength', async () => {
    const found = { file: picture.file, targets: 'face:6', threshold: 0.5, spots: [{ box: [0, 0, 8, 8], prompt: 'smile', skip: false }] };
    const places = {
        canvasTool: 'places', canvasFace: true, canvasHand: false, canvasOwn: '', canvasThreshold: 0.5,
        canvasPlacesDenoise: 0.3, canvasFound: found,
    };
    const params = canvasParams({ ...values, ...places });
    assert.deepEqual([params.detail.targets, params.detail.denoise], ['face:6', 0.3]);
    assert.match(params.spots[0].prompt, /smile/);
    const { studio, made, kept } = page({ ...places, canvasFound: null });
    await made.find();
    const [{ pipeline, snapshot }] = studio.sent;
    assert.equal(pipeline.graph.find.class_type, 'SAM3_Detect');
    assert.deepEqual([snapshot.find.canvas, snapshot.find.file], [true, picture.file]);
    made.found(snapshot.find, { width: 832, height: 1216, boxes: [[0, 0, 8, 8]] }, '/view?x');
    assert.equal(kept.canvasFound.spots.length, 1);
    assert.equal(made.build(canvasParams({ ...values, ...places })).graph.save.class_type, 'PreviewImage');
});

test('forgets the places and the growing of a step that is left', () => {
    const { made, kept } = page({ canvasFound: { file: picture.file, spots: [] }, canvasGrow: { left: 16, top: 0, right: 0, bottom: 0 } });
    made.pictureChanged(picture);
    assert.deepEqual([kept.canvasFound, kept.canvasGrow], [null, { left: 0, top: 0, right: 0, bottom: 0 }]);
});

const sheet = { file: 'anima-studio/sheet.png', width: 832, height: 1216 };

test('leads the whole picture by the colours or the lines of a sketch', () => {
    const sketch = { canvasTool: 'sketch', canvasImage: sheet, canvasSketch: 'anima-studio/s.png', canvasFollowDenoise: 0.8 };
    const colours = canvasParams({ ...values, ...sketch, canvasFollow: 'colours' });
    assert.deepEqual([colours.image, colours.upscale.denoise, colours.upscale.size], ['anima-studio/s.png', 0.8, [832, 1216]]);
    const lines = canvasParams({ ...values, ...sketch, canvasFollow: 'lines', canvasLineWeights: 'lines.safetensors', canvasLineStrength: 0.7 });
    assert.deepEqual([lines.control.file, lines.control.model, lines.control.strength], ['anima-studio/s.png', 'lines.safetensors', 0.7]);
    // Redrawing in place stays as it was
    assert.equal(canvasParams({ ...values, ...sketch, canvasFollow: 'patch' }).mask, values.canvasMask);
});

test('draws over a picture at its proportions or at the size of the generation', () => {
    const own = { i2iImage: { file: 'anima-studio/a.png', width: 2000, height: 1000 }, i2iPrompt: '', i2iDenoise: 0.6, i2iSize: 'picture' };
    const params = i2iParams({ ...values, ...own, megapixels: 1 });
    assert.deepEqual(params.size, [1456, 720]);
    assert.equal(params.run.prompt, values.prompt);
    const { graph } = new I2iPipeline(params);
    assert.deepEqual([graph.scaled.inputs.crop, graph.sampler.inputs.denoise, graph.save.class_type], ['center', 0.6, 'SaveImage']);
    const sized = i2iParams({ ...values, ...own, i2iSize: 'generation', ratio: '1:1', megapixels: 1, i2iPrompt: 'a fox' });
    assert.deepEqual([sized.size, sized.run.prompt], [[1024, 1024], 'a fox']);
});

test('remembers a closed work and brings it back as it was left', () => {
    const steps = [{ file: 'a.png', width: 832, height: 1216, tool: 'original' }, { file: 'b.png', width: 832, height: 1216, tool: 'mask' }];
    const strokes = [{ size: 10, points: [[1, 1]] }];
    const { made, kept } = page({ canvasSteps: steps, canvasAt: 1, canvasStrokes: [...strokes], canvasClosed: [], canvasFollow: 'colours' });
    made.pictureChanged(null);
    assert.deepEqual([kept.canvasSteps, kept.canvasStrokes, kept.canvasClosed.length], [[], [], 1]);
    made.pictureChanged({ file: 'c.png', width: 64, height: 64 });
    // A lone picture, untouched, is worth going back to as well
    made.reopen(0);
    assert.deepEqual([kept.canvasSteps, kept.canvasAt, kept.canvasImage.file, kept.canvasStrokes], [steps, 1, 'b.png', strokes]);
    assert.equal(kept.canvasFollow, 'colours');
    assert.deepEqual(kept.canvasClosed.map((work) => work.steps[0].file), ['c.png']);
});

test('makes one mask of all that the words name, shown and not kept', () => {
    const { graph } = new WordMaskPipeline({ image: 'anima-studio/a.png', finder: 'sam3.safetensors', targets: 'hair, jacket', threshold: 0.5 });
    assert.equal(graph.find.inputs.individual_masks, false);
    assert.equal(graph.targets.inputs.text, 'hair, jacket');
    assert.deepEqual([graph.save.class_type, graph.save.inputs.images], ['PreviewImage', ['painted', 0]]);
});

test('asks for every match of each word of a mask, but keeps a number the words bring', () => {
    assert.equal(counted(' cup, hand:2 ,, ', 50), 'cup:50, hand:2');
});

test('saves the waiting variants to the gallery, each with what made it, and keeps them waiting', async () => {
    globalThis.createImageBitmap = async () => ({ width: 832, height: 1216 });
    server({ '/view': () => [200, new Blob()], '/upload/image': () => [200, { name: 'canvas.png', subfolder: 'anima-studio' }] });
    const { studio, made, kept } = page({ canvasSteps: [{ ...picture, tool: 'original' }], canvasAt: 0 });
    const output = { filename: 'a.png', subfolder: '', type: 'temp' };
    made.arrived({ canvas: { base: picture.file, tool: 'mask' }, prompt: 'x', seed: 1 }, output);
    made.arrived({ canvas: { base: picture.file, tool: 'mask' }, prompt: 'y', seed: 2 }, output);
    await made.saveVariants([...kept.canvasVariants]);
    assert.deepEqual(studio.sent.map(({ snapshot }) => [snapshot.prompt, snapshot.seed, snapshot.source]), [['x', 1, picture.file], ['y', 2, picture.file]]);
    assert.equal(studio.sent[0].pipeline.graph.save.class_type, 'SaveImage');
    assert.equal(kept.canvasVariants.length, 2);
});

test('discards the variant looked at and leaves the others', () => {
    const { made, kept } = page({ canvasSteps: [{ ...picture, tool: 'original' }], canvasAt: 0, canvasVariants: ['a', 'b', 'c'].map((url) => ({ url })), canvasPicked: 1 });
    made.discard();
    assert.deepEqual([kept.canvasVariants.map((each) => each.url), kept.canvasPicked], [['a', 'c'], 1]);
    made.discard();
    assert.deepEqual([kept.canvasVariants.map((each) => each.url), kept.canvasPicked], [['a'], 0]);
    made.discard();
    assert.deepEqual([kept.canvasVariants, kept.canvasPicked], [[], 0]);
});

test('keeps the variants with their step, to be seen again after going back', () => {
    const steps = [{ file: 'a.png', width: 832, height: 1216, tool: 'original' }, { file: 'b.png', width: 832, height: 1216, tool: 'mask' }];
    const variants = [{ url: 'x' }, { url: 'y' }];
    const { made, kept } = page({ canvasSteps: steps, canvasAt: 0, canvasImage: steps[0], canvasStrokes: [], canvasVariants: variants, canvasPicked: 1 });
    made.goTo(1);
    assert.deepEqual(kept.canvasVariants, []);
    made.goTo(0);
    assert.deepEqual([kept.canvasVariants, kept.canvasPicked], [variants, 1]);
});

test('keeps no more variants on the steps than the storage can take', () => {
    const steps = ['a', 'b', 'c'].map((name) => ({ file: `${name}.png`, width: 64, height: 64, tool: 'mask' }));
    const many = (count) => Array.from({ length: count }, (_, i) => ({ url: `v${i}` }));
    const { made, kept } = page({ canvasSteps: [{ ...steps[0], variants: many(20) }, { ...steps[1], variants: many(10) }, steps[2]], canvasAt: 2, canvasImage: steps[2], canvasStrokes: [], canvasVariants: many(8), canvasPicked: 0 });
    made.goTo(1);
    assert.deepEqual(kept.canvasSteps.map((step) => step.variants?.length), [0, 10, 8]);
});
