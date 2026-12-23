import './browser.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    bend, CAMERA, cleanItems, commonText, deeper, flipDepth, frameAround, frameOn, outline, sides, framing, inFrame, freeSpot, mannequin, setShoulders, SHOULDERS, shoulders, mirror, pieces, PARENT, sub, thing, told, viewOf, viewWords, warnings, world,
} from '../web/data/scene.js';
import { closeness, ScenePipeline } from '../web/pipelines/scene.js';

const view = viewOf(CAMERA, [1248, 832]);
const bones = (item) => item.joints.map((joint, i) => (PARENT[i] === null ? 0 : Math.hypot(...sub(joint, item.joints[PARENT[i]])).toFixed(5)));
const screen = (item, joint) => view.project(view.toView(world(item, item.joints[joint])));

test('a bent or flipped joint keeps the length of every bone', () => {
    const item = mannequin('wave', 0.3, -0.2);
    Object.assign(item, { turn: 40, lean: 15, side: -20, scale: 1.3 });
    const lengths = bones(item);
    const hand = screen(item, 5);
    bend(item, 4, [hand.x + 80, hand.y + 60], true, view);
    bend(item, 5, [hand.x - 200, hand.y], false, view);
    flipDepth(item, 8, view);
    assert.deepEqual(bones(item), lengths);
    assert.equal(item.bent, true);
});

test('a joint goes where it is pointed at, within the reach of its bone', () => {
    const item = mannequin('stand');
    const elbow = screen(item, 4);
    bend(item, 5, [elbow.x + 20, elbow.y], true, view);
    const hand = screen(item, 5);
    assert.ok(Math.abs(hand.y - elbow.y) < 4 && hand.x > elbow.x);
});

test('the words say what the silhouette cannot', () => {
    const item = mannequin('stand');
    assert.deepEqual(viewWords(item, view), []);
    item.turn = 180;
    assert.match(viewWords(item, view)[0], /^from behind/);
    item.turn = 90;
    assert.equal(viewWords(item, view)[0], 'from side, profile');
    item.turn = 0;
    assert.ok(viewWords(item, viewOf({ yaw: 0, pitch: 40, far: 4 }, [1248, 832])).includes('from above'));
    item.text = 'a cat girl';
    item.action = 'sitting';
    assert.equal(told(item, view), 'a cat girl, sitting');
    // A thing without a text is still named
    assert.equal(told(thing('box'), view), 'box');
});

test('nearer and farther keep the place on the picture', () => {
    const item = mannequin('stand', 0.6);
    const before = view.project(view.toView(item.pos));
    deeper(item, -0.8, view);
    const after = view.project(view.toView(item.pos));
    assert.ok(Math.abs(after.x - before.x) < 1e-6 && Math.abs(after.y - before.y) < 1e-6);
    assert.ok(after.s < before.s);
});

test('mirroring twice gives the figure back', () => {
    const item = mannequin('point');
    item.turn = 30;
    const before = structuredClone(item);
    mirror(item);
    assert.notDeepEqual(item.joints, before.joints);
    mirror(item);
    assert.deepEqual(item, before);
});

test('pieces come the farthest first, and the eyes go out of sight from behind', () => {
    const [near, far] = [mannequin('stand', -0.5, 0.5), mannequin('stand', 0.5, -1)];
    const order = pieces([near, far, thing('box'), thing('ball')], view);
    assert.ok(order.every((each, i) => !i || order[i - 1].z <= each.z));
    const eyes = (item) => pieces([item], view).flatMap((each) => each.shapes).filter((shape) => shape.eye).length;
    assert.equal(eyes(near), 2);
    near.turn = 180;
    assert.equal(eyes(near), 0);
});

test('warns of a figure cut by the frame and of figures covering each other', () => {
    const kinds = (items) => warnings(items, view).map((each) => each.kind);
    assert.deepEqual(kinds([mannequin('stand', -0.6), mannequin('stand', 0.6)]), []);
    assert.deepEqual(kinds([mannequin('stand', 3)]), ['out']);
    assert.deepEqual(kinds([mannequin('stand', 0.92)]), ['edge']);
    assert.deepEqual(kinds([mannequin('stand'), mannequin('stand', 0.05)]), ['overlap']);
    assert.deepEqual(kinds([mannequin('stand'), mannequin('stand', 0.22)]), ['touch']);
});

test('the common text gets the number of figures unless it says it', () => {
    const two = [mannequin('stand'), mannequin('sit'), thing('box')];
    assert.equal(commonText('park, ', two), 'park, 2people');
    assert.equal(commonText('1girl, 1boy, park', two), '1girl, 1boy, park');
    assert.equal(commonText('park', [mannequin('stand')]), 'park, solo');
    assert.equal(commonText('park', [thing('ball')]), 'park');
});

test('new figures are put inside the frame and apart', () => {
    for (const size of [[1248, 832], [832, 1248], [1024, 1024]]) {
        const items = [];
        const seen = viewOf(CAMERA, size);
        for (const pose of ['wave', 'sit']) items.push(mannequin(pose, freeSpot(items, size)));
        assert.ok(!warnings(items, seen).some((each) => each.kind === 'edge'), `${size}`);
    }
});

test('the shoulders change their width and the arms keep their bones', () => {
    const item = mannequin('crossed');
    const long = (a, b) => Math.hypot(...item.joints[a].map((v, i) => v - item.joints[b][i]));
    assert.ok(Math.abs(shoulders(item) - SHOULDERS) < 1e-9);
    const bones = [long(3, 4), long(4, 5), long(6, 7), long(7, 8)];
    setShoulders(item, 0.3);
    assert.ok(Math.abs(shoulders(item) - 0.3) < 1e-9);
    [long(3, 4), long(4, 5), long(6, 7), long(7, 8)].forEach((length, i) => assert.ok(Math.abs(length - bones[i]) < 1e-9));
});

test('the frame moves and narrows over the view, and the shot gets its words', () => {
    const size = [1216, 832];
    const item = mannequin('stand');
    assert.equal(framing([item], viewOf(CAMERA, size)), '');
    for (const [part, words] of [['cowboy', 'cowboy shot'], ['upper', 'upper body'], ['portrait', 'portrait, close-up, head and shoulders, face focus']]) {
        const seen = viewOf({ ...CAMERA, ...frameOn(item, CAMERA, part) }, size);
        assert.equal(framing([item], seen), words, part);
        assert.deepEqual(warnings([item], seen), [], part);
    }
    const aside = viewOf({ ...CAMERA, frameX: 1, frameW: 0.45, frameH: 0.3 }, size);
    assert.equal(inFrame(item, aside), false);
    assert.equal(commonText('park, full body', [item], 'upper body'), 'park, solo, upper body');
});

test('a joint is bent where it is pointed at in a moved frame too', () => {
    const view = viewOf({ ...CAMERA, frameX: 0.3, frameY: -0.2, frameW: 0.75, frameH: 0.5 }, [1216, 832]);
    const item = mannequin('stand');
    const at = () => view.project(view.toView(world(item, item.joints[4])));
    const to = [at().x + 20, at().y];
    bend(item, 4, to, true, view);
    // Within what the change of its depth moves it
    assert.ok(Math.abs(at().x - to[0]) < 6 && Math.abs(at().y - to[1]) < 6, `${[at().x - to[0], at().y - to[1]]}`);
});

test('the frame takes any shape within limits and can be drawn about everything', () => {
    assert.deepEqual(sides(1.5, 1), { frameW: 1.5, frameH: 1 });
    assert.deepEqual(sides(9, 1), { frameW: 2.5, frameH: 1 });
    assert.deepEqual(sides(0.01, 1), { frameW: 0.4, frameH: 1 });
    const items = [mannequin('wave', -0.5), mannequin('sit', 0.5)];
    const around = frameAround(items, CAMERA);
    const view = viewOf({ ...CAMERA, ...around }, [Math.round(1000 * around.frameW / around.frameH), 1000]);
    for (const item of items) {
        const [x0, y0, x1, y1] = outline(item, view);
        assert.ok(x0 >= 0 && y0 >= 0 && x1 <= view.width && y1 <= view.height);
    }
    assert.equal(framing(items, view), '');
});

test('the run holds the map with the weight and the end asked for, and they are told', () => {
    const run = { model: 'm', prompt: 'p', negative: 'n', loras: [], seed: 1, steps: 20, cfg: 4, sampler: 'euler', scheduler: 'simple' };
    const { graph } = new ScenePipeline({ run, size: [1216, 832], map: 'map.png', regions: [{ mask: 'm.png', text: 'a' }], weights: 'w.safetensors', strength: 1.1, end: 0.7 });
    assert.deepEqual([graph.control.inputs.strength, graph.control.inputs.end_percent], [1.1, 0.7]);
    assert.deepEqual([closeness(0.25, 0.15), closeness(0.65, 0.35), closeness(0.8, 0.5), closeness(0.8, 0.15)], [1, 4, 5, 1]);
});

test('takes from the storage only what can be drawn', () => {
    const good = mannequin('stand');
    assert.deepEqual(cleanItems([good, thing('box'), { ...good, joints: [] }, { kind: 'car' }, null, { ...good, pos: [0, NaN, 0] }]).length, 2);
    assert.deepEqual(cleanItems('nonsense'), []);
    assert.equal(cleanItems(Array(20).fill(good)).length, 8);
});

test('the run draws each region from its mask under the map', () => {
    const run = { model: 'm', prompt: 'park, 2people', negative: 'bad', loras: [], seed: 1, steps: 20, cfg: 4, sampler: 'euler', scheduler: 'simple' };
    const { graph } = new ScenePipeline({
        run, size: [1248, 832], map: 'map.png', weights: 'anima_regional.safetensors', closeContact: true,
        regions: [{ mask: 'a.png', text: 'girl' }, { mask: 'b.png', text: 'boy' }], strength: 0.8, end: 0.35,
    });
    assert.deepEqual(graph.regions.inputs.mask_2, ['region_mask_2', 0]);
    assert.equal(graph.regions.inputs.text_1, 'girl');
    assert.equal(graph.regions.inputs.close_contact, true);
    // The weights patch the model of the regions, and the sampler reads their prompt
    assert.deepEqual(graph.control.inputs.model, ['regions', 0]);
    assert.deepEqual(graph.sampler.inputs.positive, ['regions', 1]);
    assert.deepEqual(graph.sampler.inputs.model, ['control', 0]);
    assert.equal(graph.control.inputs.end_percent, 0.35);
    assert.equal(graph.save.class_type, 'SaveImage');
});

test('tells the model where a camera that went over the top looks from', () => {
    const item = mannequin('stand', 0, 0);
    const words = (pitch) => viewWords(item, viewOf({ yaw: 0, pitch, far: 4 }, [1248, 832]));
    assert.ok(words(90).includes('from above'));
    assert.ok(words(-90).includes('from below'));
    assert.ok(!words(90).includes('upside-down'));
    assert.ok(words(170).includes('upside-down'));
    assert.ok(!words(170).includes('from above'));
});

test('keeps the view while something is dragged, and shows the picture after', async () => {
    const shown = new Set();
    const button = () => ({ addEventListener() {}, setAttribute() {} });
    const buttons = { viewWork: button(), viewResult: button() };
    const before = globalThis.document;
    globalThis.document = {
        getElementById: (id) => buttons[id],
        body: { classList: { toggle: (name, on) => (on ? shown.add(name) : shown.delete(name)) } },
    };
    try {
        const { initStage } = await import('../web/blocks/stage.js');
        const stage = initStage();
        const release = stage.hold();
        stage.result();
        assert.equal(shown.has('show-result'), false);
        release();
        assert.equal(shown.has('show-result'), true);
        // Nothing arrived while held: nothing changes on release
        stage.work();
        stage.hold()();
        assert.equal(shown.has('show-result'), false);
    } finally {
        globalThis.document = before;
    }
});

test('draws arms and legs thinner towards the hand and the foot', () => {
    const item = mannequin('stand', 0, 0);
    const limbs = pieces([item], view).flatMap((each) => each.shapes).filter((shape) => shape.type === 'polygon');
    assert.equal(limbs.length, 8);
    for (const { points } of limbs) {
        const ys = points.map(([, y]) => y);
        const wide = (near) => {
            const xs = points.filter(([, y]) => Math.abs(y - near) < (Math.max(...ys) - Math.min(...ys)) * 0.15).map(([x]) => x);
            return Math.max(...xs) - Math.min(...xs);
        };
        assert.ok(wide(Math.min(...ys)) > wide(Math.max(...ys)));
    }
});
