// The scene: mannequins and things standing in space, seen by a camera. Everything here is
// plain numbers; the editor draws it and the page makes of it what the model is given.
//
// A figure is 1 unit high around its hips: x to the right, y up, z towards the viewer.

export const MAX_ITEMS = 8;
// The first three are the colours the regional weights were seen to work with
export const COLOURS = ['#92ff22', '#ff22ff', '#22aaff', '#ffaa22', '#ff3344', '#22ffcc', '#ffee22', '#9966ff'];
const TARGET = [0, 0.5, 0];
export const CAMERA = { yaw: 0, pitch: 8, far: 4 };
export const VIEWS = { front: [0, 8], side: [35, 8], above: [0, 42], below: [0, -28] };

// Joints: 0 hips, 1 neck, 2 head, 3-5 one arm, 6-8 the other, 9-11 one leg, 12-14 the other
export const PARENT = [null, 0, 1, 1, 3, 4, 1, 6, 7, 0, 9, 10, 0, 12, 13];
// The joints that are taken hold of; the head is held by its crown
export const HANDLES = [1, 4, 5, 7, 8, 10, 11, 13, 14];
const under = (joint, of) => joint !== null && (joint === of || under(PARENT[joint], of));
const BASE = [[0, 0, 0], [0, 0.33, 0], [0, 0.45, 0],
    [-0.11, 0.30, 0], [-0.15, 0.15, 0], [-0.17, 0, 0.02],
    [0.11, 0.30, 0], [0.15, 0.15, 0], [0.17, 0, 0.02],
    [-0.06, -0.02, 0], [-0.07, -0.25, 0.01], [-0.08, -0.47, 0],
    [0.06, -0.02, 0], [0.07, -0.25, 0.01], [0.08, -0.47, 0]];
// What is moved from standing, and the words of the pose: the silhouette alone does not say it
export const POSES = {
    stand: { action: 'standing', joints: {} },
    wave: { action: 'standing, waving', joints: { 4: [-0.25, 0.30, 0.03], 5: [-0.27, 0.46, 0.08] } },
    sit: {
        action: 'sitting',
        hips: 0.27,
        joints: { 10: [-0.08, -0.03, 0.23], 11: [-0.09, -0.26, 0.25], 13: [0.08, -0.03, 0.23], 14: [0.09, -0.26, 0.25], 5: [-0.10, 0.03, 0.14], 8: [0.10, 0.03, 0.14] },
    },
    point: { action: 'standing, pointing to the side', joints: { 7: [0.25, 0.32, 0.04], 8: [0.40, 0.35, 0.08] } },
    crossed: { action: 'standing, crossed arms', joints: { 4: [-0.14, 0.16, 0.07], 5: [0.06, 0.20, 0.11], 7: [0.14, 0.15, 0.07], 8: [-0.06, 0.18, 0.13] } },
    reach: { action: 'reaching towards viewer, outstretched hand, foreshortening', joints: { 7: [0.12, 0.24, 0.14], 8: [0.08, 0.27, 0.29] } },
};

// From shoulder to shoulder, as one is made; the poses above are written for wider ones
export const SHOULDERS = 0.17;

export const shoulders = (item) => Math.hypot(...sub(item.joints[6], item.joints[3]));

// Wider or narrower in the shoulders: each arm moves whole, its bones keep their length
export function setShoulders(item, width) {
    const step = mul(unit(sub(item.joints[6], item.joints[3])), (width - shoulders(item)) / 2);
    item.joints = item.joints.map((joint, index) => (index >= 3 && index <= 5 ? sub(joint, step) : index >= 6 && index <= 8 ? add(joint, step) : joint));
}

export function mannequin(pose, x = 0, z = 0) {
    const { action, joints, hips = 0.47 } = POSES[pose];
    const made = {
        kind: 'figure', text: '', action, bent: false, pos: [x, hips, z], scale: 1, turn: 0, lean: 0, side: 0, head: [0, 0],
        joints: BASE.map((point, index) => [...(joints[index] ?? point)]),
    };
    setShoulders(made, SHOULDERS);
    return made;
}

export const thing = (kind) => ({
    kind, text: '', action: '', pos: [0, kind === 'box' ? 0.15 : 0.2, 0.3], scale: 1, turn: 0, lean: 0, side: 0,
});

const numbers = (value, count) => Array.isArray(value) && value.length === count && value.every(Number.isFinite);

// Where the next one is put: apart from the others and inside the frame, however narrow it is
export function freeSpot(items, [width, height]) {
    // Half of what the camera sees across at the middle of the scene, less the room of an arm
    const half = Math.max(0.12, width / (2 * 0.78 * height) - 0.38);
    return [-1, 1, 0, -0.5, 0.5][items.length % 5] * half;
}

// Only what can be drawn: the settings are read from the storage of the browser
export function cleanItems(items) {
    if (!Array.isArray(items)) return [];
    return items.filter((item) => item && ['figure', 'box', 'ball'].includes(item.kind)
        && numbers(item.pos, 3) && [item.scale, item.turn, item.lean, item.side].every(Number.isFinite)
        && (item.kind !== 'figure' || (numbers(item.head, 2) && Array.isArray(item.joints)
            && item.joints.length === BASE.length && item.joints.every((joint) => numbers(joint, 3)))))
        .slice(0, MAX_ITEMS);
}

// Vectors and turns
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const rad = (degrees) => degrees * Math.PI / 180;
const rx = ([x, y, z], a) => [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
export const ry = ([x, y, z], a) => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
const rz = ([x, y, z], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
// Turns v about the axis k
const about = (v, k, a) => add(add(mul(v, Math.cos(a)), mul(cross(k, v), Math.sin(a))), mul(k, dot(k, v) * (1 - Math.cos(a))));

// The frame of the picture is any rectangle over what the camera sees. All in heights of
// that view, which is 1.5 wide: frameX and frameY are how far the middle of the frame is
// from its middle, frameW and frameH the sides of the frame
export const VIEW_WIDE = 1.5;
export const FRAME = { frameX: 0, frameY: 0, frameW: VIEW_WIDE, frameH: 1 };
// How small, how large and how long a frame may be
export const FRAME_LIMITS = { small: 0.15, wide: 3, tall: 2, narrowest: 0.4, widest: 2.5 };

// A frame of this width and height, brought within the limits
export function sides(wide, tall) {
    const { small, narrowest, widest } = FRAME_LIMITS;
    const h = Math.max(small, Math.min(FRAME_LIMITS.tall, tall));
    const w = Math.max(small, Math.min(FRAME_LIMITS.wide, wide));
    return { frameW: Math.max(h * narrowest, Math.min(h * widest, w)), frameH: h };
}

// A camera over a picture of this size, which has the shape of the frame
export function viewOf(camera, [width, height]) {
    const { frameX, frameY, frameH } = { ...FRAME, ...camera };
    // Pixels of the picture in one height of the view
    const pixels = height / frameH;
    // The whole of what the camera sees, in the pixels of the picture
    const base = { x: width / 2 - (VIEW_WIDE / 2 + frameX) * pixels, y: height / 2 - (0.5 + frameY) * pixels, width: VIEW_WIDE * pixels, height: pixels };
    const focal = 0.78 * 4;
    const toView = (world) => rx(ry(sub(world, TARGET), -rad(camera.yaw)), rad(camera.pitch));
    const fromView = (view) => add(ry(rx(view, -rad(camera.pitch)), rad(camera.yaw)), TARGET);
    // A point of the view on the picture, and how many pixels a unit is at that depth
    const project = (v) => {
        const s = focal / Math.max(0.4, camera.far - v[2]);
        return { x: base.x + (VIEW_WIDE / 2 + v[0] * s) * pixels, y: base.y + (0.5 - v[1] * s) * pixels, s: s * pixels };
    };
    return { camera, width, height, base, toView, fromView, project };
}

export const world = (item, local) => add(item.pos, ry(rx(rz(mul(local, item.scale), rad(item.side)), rad(item.lean)), rad(item.turn)));
const local = (item, point) => mul(rz(rx(ry(sub(point, item.pos), -rad(item.turn)), -rad(item.lean)), -rad(item.side)), 1 / item.scale);
const jointViews = (item, view) => item.joints.map((joint) => view.toView(world(item, joint)));

// Where the head looks, as directions of the view: ahead, up and to its right
function face(item, view) {
    const up = unit(sub(item.joints[2], item.joints[1]));
    let ahead = ry(rx([0, 0, 1], rad(item.head[1])), rad(item.head[0]));
    ahead = unit(sub(ahead, mul(up, dot(ahead, up))));
    const direction = (d) => unit(sub(view.toView(world(item, add(item.joints[2], d))), view.toView(world(item, item.joints[2]))));
    return { ahead: direction(ahead), up: direction(up), right: direction(cross(up, ahead)) };
}

// What the view of a figure means in the words of the model
export function viewWords(item, view) {
    if (item.kind !== 'figure') return [];
    const side = (v) => {
        const angle = Math.abs(Math.atan2(v[0], v[2]) * 180 / Math.PI);
        if (angle >= 120) return 'from behind, back turned to the viewer, facing away';
        return angle >= 65 ? 'from side, profile' : angle >= 25 ? 'three-quarter view' : '';
    };
    const head = side(face(item, view).ahead);
    const body = side(unit(sub(view.toView(world(item, [0, 0, 1])), view.toView(world(item, [0, 0, 0])))));
    const back = (words) => words.startsWith('from behind');
    let gaze = '';
    // The camera may have gone over the top: its height and whether it stands on its head
    const turn = view.camera.pitch * Math.PI / 180;
    const height = Math.asin(Math.sin(turn)) * 180 / Math.PI;
    if (back(body) && !back(head)) gaze = 'looking back';
    else if (head !== body) gaze = head ? 'looking to the side' : 'looking at viewer';
    return [body, gaze,
        item.head[1] <= -25 ? 'looking up' : item.head[1] >= 25 ? 'looking down' : '',
        height >= 25 ? 'from above' : height <= -15 ? 'from below' : '',
        Math.cos(turn) < -0.5 ? 'upside-down' : '',
        Math.abs(item.side) >= 60 || Math.abs(item.lean) >= 60 ? 'lying' : ''].filter(Boolean);
}

// The whole of what one item says; a thing without a text is named by what it is
export const told = (item, view) => [item.text.trim() || (item.kind === 'figure' ? '' : item.kind), item.action?.trim(), ...viewWords(item, view)]
    .filter(Boolean).join(', ');

// The joint stands nearer to the viewer than the one it hangs from
export const isFront = (item, joint, view) => {
    const views = jointViews(item, view);
    return views[joint][2] >= views[PARENT[joint]][2] - 1e-6;
};

// Turns the bone of a joint from where it is to `next` (of the view), with all that hangs on it
function swing(item, joint, views, next, view) {
    const root = views[PARENT[joint]];
    const old = sub(views[joint], root);
    const axis = cross(old, next);
    if (Math.hypot(...axis) < 1e-9) return;
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(unit(old), unit(next)))));
    views.forEach((point, index) => {
        if (under(index, joint)) item.joints[index] = local(item, view.fromView(add(root, about(sub(point, root), unit(axis), angle))));
    });
    item.bent = true;
}

// Puts a joint where it is pointed at, the bone keeping its length: pointed short of its
// length, it comes out towards the viewer or goes back
export function bend(item, joint, [sx, sy], front, view) {
    const views = jointViews(item, view);
    const root = views[PARENT[joint]];
    const long = Math.hypot(...sub(views[joint], root));
    const { s } = view.project(views[joint]);
    // Where the line of sight meets the picture
    const middle = view.project([0, 0, 0]);
    let dx = (sx - middle.x) / s - root[0];
    let dy = (middle.y - sy) / s - root[1];
    const across = Math.hypot(dx, dy);
    if (across > long) {
        dx *= long / across;
        dy *= long / across;
    }
    swing(item, joint, views, [dx, dy, (front ? 1 : -1) * Math.sqrt(Math.max(0, long * long - dx * dx - dy * dy))], view);
}

// A joint taken from in front of the one it hangs from to behind it, and back
export function flipDepth(item, joint, view) {
    const views = jointViews(item, view);
    const [x, y, z] = sub(views[joint], views[PARENT[joint]]);
    swing(item, joint, views, [x, y, -z], view);
}

export function mirror(item) {
    item.turn = -item.turn;
    item.side = -item.side;
    if (item.kind !== 'figure') return;
    item.joints = item.joints.map(([x, y, z]) => [-x, y, z]);
    for (const [a, b] of [[3, 6], [4, 7], [5, 8], [9, 12], [10, 13], [11, 14]]) [item.joints[a], item.joints[b]] = [item.joints[b], item.joints[a]];
    item.head = [-item.head[0], item.head[1]];
}

// Nearer or farther along the line of sight: the place on the picture stays
export function deeper(item, step, view) {
    const [x, y, z] = view.toView(item.pos);
    const { far } = view.camera;
    const next = Math.min(far - 0.8, z + step);
    const k = (far - next) / (far - z);
    item.pos = view.fromView([x * k, y * k, next]);
}

// Arms and legs as widths at their two joints: round ones of an even width turned into
// something odd when the weights held the picture close to them
const LIMBS = [
    [[3, 4], [0.064, 0.046]], [[4, 5], [0.046, 0.030]], [[6, 7], [0.064, 0.046]], [[7, 8], [0.046, 0.030]],
    [[9, 10], [0.086, 0.056]], [[10, 11], [0.056, 0.034]], [[12, 13], [0.086, 0.056]], [[13, 14], [0.056, 0.034]],
];

// A cone with round ends: the outline around two circles
function cone(a, r, b, q) {
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    // Seen end on, one circle holds the other
    if (long <= Math.abs(r - q)) return r > q ? { type: 'circle', x: a.x, y: a.y, r } : { type: 'circle', x: b.x, y: b.y, r: q };
    const along = Math.atan2(b.y - a.y, b.x - a.x);
    const aside = Math.acos((r - q) / long);
    const arc = (at, radius, from, to) => Array.from({ length: 9 }, (_, i) => {
        const angle = along + from + (to - from) * i / 8;
        return [at.x + radius * Math.cos(angle), at.y + radius * Math.sin(angle)];
    });
    return { type: 'polygon', points: [...arc(b, q, -aside, aside), ...arc(a, r, aside, 2 * Math.PI - aside)] };
}

// Everything there is to paint, the farthest first: lines with round ends, circles and
// polygons, each with the number of its item
export function pieces(items, view) {
    const out = [];
    items.forEach((item, index) => {
        const at = (z, shapes) => out.push({ index, z, shapes });
        if (item.kind === 'ball') {
            const v = view.toView(item.pos);
            const p = view.project(v);
            at(v[2], [{ type: 'circle', x: p.x, y: p.y, r: 0.2 * item.scale * p.s }]);
            return;
        }
        if (item.kind === 'box') {
            const corner = (i) => view.toView(world(item, [i & 1 ? 0.3 : -0.3, i & 2 ? 0.15 : -0.15, i & 4 ? 0.18 : -0.18]));
            for (const side of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]]) {
                const views = side.map(corner);
                const points = views.map(view.project).map(({ x, y }) => [x, y]);
                at(views.reduce((sum, v) => sum + v[2], 0) / 4, [{ type: 'polygon', points }]);
            }
            return;
        }
        const views = jointViews(item, view);
        const line = (a, b, thick) => {
            const pa = view.project(views[a]);
            const pb = view.project(views[b]);
            return { type: 'line', x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, width: thick * item.scale * (pa.s + pb.s) / 2 };
        };
        const middle = (a, b) => (views[a][2] + views[b][2]) / 2;
        // The torso is one piece, so that its parts are not edged against each other
        at(middle(0, 1), [line(0, 1, 0.125), line(3, 6, 0.075), line(9, 12, 0.085)]);
        at(middle(1, 2) - 0.001, [line(1, 2, 0.05)]);
        for (const [[a, b], [wide, narrow]] of LIMBS) {
            const [pa, pb] = [view.project(views[a]), view.project(views[b])];
            at(middle(a, b), [cone(pa, wide / 2 * item.scale * pa.s, pb, narrow / 2 * item.scale * pb.s)]);
        }
        const centre = views[2];
        const mid = view.project(centre);
        const radius = 0.075 * item.scale;
        const look = face(item, view);
        const toEye = unit(sub([0, 0, view.camera.far], centre));
        const eyes = [-0.42, 0.42].map((aside) => unit(add(add(look.ahead, mul(look.right, aside)), mul(look.up, 0.1))))
            .filter((d) => dot(d, toEye) >= 0.15)
            .map((d) => {
                const eye = view.project(add(centre, mul(d, radius * 0.92)));
                return { type: 'circle', x: eye.x, y: eye.y, r: radius * mid.s * 0.15, eye: true };
            });
        at(centre[2] + radius * 0.6, [{ type: 'circle', x: mid.x, y: mid.y, r: radius * mid.s }, ...eyes]);
    });
    return out.sort((a, b) => a.z - b.z);
}

// The rectangle a figure takes on the picture, as [left, top, right, bottom]
export function outline(item, view) {
    const points = item.joints.map((joint) => view.project(view.toView(world(item, joint))));
    const head = points[2];
    const r = 0.075 * item.scale * head.s;
    points.push({ x: head.x - r, y: head.y - r }, { x: head.x + r, y: head.y + r });
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Something of it is inside the frame
export function inFrame(item, view) {
    const points = pieces([item], view).flatMap(({ shapes }) => shapes.flatMap((shape) => (shape.type === 'line' ? [[shape.x1, shape.y1], [shape.x2, shape.y2]]
        : shape.type === 'circle' ? [[shape.x, shape.y]] : shape.points)));
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    return Math.max(...xs) > 0 && Math.min(...xs) < view.width && Math.max(...ys) > 0 && Math.min(...ys) < view.height;
}

const SHOTS = ['portrait', 'upper body', 'cowboy shot', ''];

// How much of a figure the frame shows from the head down; '' is the whole of it
function shot(item, view) {
    const y = (joint) => view.project(view.toView(world(item, item.joints[joint]))).y;
    const most = view.height * 1.03;
    if (Math.max(y(11), y(14)) <= most) return '';
    if (Math.max(y(10), y(13)) <= most) return 'cowboy shot';
    return (y(0) + y(1)) / 2 <= most ? 'upper body' : 'portrait';
}

// A close shot has to be said in so many words: with "portrait" alone the big silhouette was
// taken for hair, or the figure drawn to the waist
const CLOSE = 'portrait, close-up, head and shoulders, face focus';

// The words for the shot: those of the figure that is seen the most
export function framing(items, view) {
    const shots = items.filter((item) => item.kind === 'figure' && inFrame(item, view)).map((item) => SHOTS.indexOf(shot(item, view)));
    if (!shots.length) return '';
    const most = SHOTS[Math.max(...shots)];
    return most === 'portrait' ? CLOSE : most;
}

// The whole view with 1000 pixels to its height, to reckon frames on
const wholeView = (camera) => viewOf({ ...camera, ...FRAME }, [1000 * VIEW_WIDE, 1000]);

// The frame of this shape and size about a rectangle of the whole view
const frameAt = ([x, y], wide, tall) => ({ frameX: x / 1000 - VIEW_WIDE / 2, frameY: y / 1000 - 0.5, ...sides(wide, tall) });

// The frame that takes a figure from the head down to here: 'cowboy', 'upper' or
// 'portrait'; it keeps the shape it has
export function frameOn(item, camera, part) {
    const view = wholeView(camera);
    const at = (joint) => view.project(view.toView(world(item, item.joints[joint])));
    const [hips, neck, head] = [at(0), at(1), at(2)];
    const top = Math.min(head.y - 0.075 * item.scale * head.s, neck.y);
    const bottom = { cowboy: (at(10).y + at(13).y) / 2, upper: hips.y, portrait: neck.y + (hips.y - neck.y) * 0.4 }[part];
    const margin = (bottom - top) * 0.07;
    const { frameW, frameH } = { ...FRAME, ...camera };
    const shape = frameW / frameH;
    const tall = Math.max((bottom - top + margin) / 1000, Math.abs(at(6).x - at(3).x) * 1.5 / 1000 / shape);
    return frameAt([neck.x, top - margin + tall * 500], tall * shape, tall);
}

// The frame about all there is, with a little room around
export function frameAround(items, camera) {
    if (!items.length) return { ...FRAME };
    const view = wholeView(camera);
    const points = items.flatMap((item) => pieces([item], view).flatMap(({ shapes }) => shapes.flatMap((shape) => {
        if (shape.type === 'polygon') return shape.points;
        if (shape.type === 'circle') return [[shape.x - shape.r, shape.y - shape.r], [shape.x + shape.r, shape.y + shape.r]];
        const r = shape.width / 2;
        return [[shape.x1 - r, shape.y1 - r], [shape.x1 + r, shape.y1 + r], [shape.x2 - r, shape.y2 - r], [shape.x2 + r, shape.y2 + r]];
    })));
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const room = 0.06 * Math.max(x1 - x0, y1 - y0);
    let [wide, tall] = [(x1 - x0 + 2 * room) / 1000, (y1 - y0 + 2 * room) / 1000];
    // Not narrower than a picture can be: the other side grows
    wide = Math.max(wide, tall * 0.6);
    tall = Math.max(tall, wide / 2);
    return frameAt([(x0 + x1) / 2, (y0 + y1) / 2], wide, tall);
}

// What the tests showed to go wrong: a head cut by the frame, or a whole figure cut at its
// side, and two that cover each other. A light touch is not wrong, but the model is told
// that the figures are in contact
export function warnings(items, view) {
    const figures = items.map((item, index) => ({ item, number: index + 1 })).filter(({ item }) => item.kind === 'figure' && inFrame(item, view))
        .map(({ item, number }) => ({ item, number, box: outline(item, view) }));
    const cut = ({ item, box: [x0, , x1] }) => {
        const head = view.project(view.toView(world(item, item.joints[2])));
        const r = 0.075 * item.scale * head.s;
        return head.x - r < 0 || head.y - r < 0 || head.x + r > view.width || head.y + r > view.height
            || (!shot(item, view) && (x0 < 0 || x1 > view.width));
    };
    const out = figures.filter(cut).map(({ number }) => ({ kind: 'edge', a: number }));
    items.forEach((item, index) => {
        if (!inFrame(item, view)) out.push({ kind: 'out', a: index + 1 });
    });
    figures.forEach((a, i) => figures.slice(i + 1).forEach((b) => {
        const across = Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]);
        const down = Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]);
        if (across <= 0 || down <= 0) return;
        const area = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0);
        const much = across * down / Math.min(area(a.box), area(b.box)) > 0.45;
        out.push({ kind: much ? 'overlap' : 'touch', a: a.number, b: b.number });
    }));
    return out;
}

// The common text, with the number of figures unless it says so itself: without it extra
// people come up
export function commonText(common, items, shown = '') {
    const figures = items.filter((item) => item.kind === 'figure').length;
    let text = common.trim().replace(/[\s,]+$/, '');
    // A frame that cuts the figures speaks against "full body"
    if (shown) text = text.replace(/(,\s*)?\bfull body\b/gi, '').replace(/^[\s,]+/, '');
    const counted = !figures || /\b(\d\+?\s?(people|girls?|boys?|others?)|solo|no humans)\b/i.test(text);
    return [text, !counted && (figures === 1 ? 'solo' : `${figures}people`), shown].filter(Boolean).join(', ');
}
