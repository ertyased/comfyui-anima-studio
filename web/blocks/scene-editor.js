// The editor of a scene: the mannequins on the floor as the camera sees them, taken hold of
// with the pointer. The same pieces are painted for the model, flat on black.

import { $ } from '../core/dom.js';
import {
    add, bend, CAMERA, COLOURS, deeper, flipDepth, FRAME, HANDLES, isFront, outline, pieces, ry, sides, VIEW_WIDE, viewOf, world,
} from '../data/scene.js';

const NS = 'http://www.w3.org/2000/svg';
const EDGE = '#111';

const svgElement = (tag, attributes, parent) => {
    const made = document.createElementNS(NS, tag);
    for (const name in attributes) made.setAttribute(name, attributes[name]);
    parent?.append(made);
    return made;
};

// The pieces of the items on a canvas. `colour` gives the fill of an item
function paint(context, items, view, colour) {
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const { index, shapes } of pieces(items, view)) {
        for (const shape of shapes) {
            context.fillStyle = context.strokeStyle = shape.eye ? '#000' : colour(index);
            context.beginPath();
            if (shape.type === 'line') {
                context.lineWidth = shape.width;
                context.moveTo(shape.x1, shape.y1);
                context.lineTo(shape.x2, shape.y2);
                context.stroke();
            } else if (shape.type === 'circle') {
                context.arc(shape.x, shape.y, shape.r, 0, 2 * Math.PI);
                context.fill();
            } else {
                shape.points.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
                context.closePath();
                context.lineWidth = 1;
                context.stroke();
                context.fill();
            }
        }
    }
}

const sheet = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
const blobOf = (canvas) => new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('toBlob'))), 'image/png'));

// The picture the regional weights read: flat silhouettes in their colours on black
export function mapBlob(items, view) {
    const canvas = sheet(view.width, view.height);
    const context = canvas.getContext('2d');
    context.fillStyle = '#000';
    context.fillRect(0, 0, view.width, view.height);
    paint(context, items, view, (index) => COLOURS[index % COLOURS.length]);
    return blobOf(canvas);
}

// Where the region of one item is: what is seen of it, grown by a margin
export function maskBlob(items, view, one) {
    const seen = sheet(view.width, view.height);
    const context = seen.getContext('2d');
    context.fillStyle = '#000';
    context.fillRect(0, 0, view.width, view.height);
    paint(context, items, view, (index) => (index === one ? '#fff' : '#000'));
    const margin = Math.max(1, Math.round(view.width * 15 / 1216));
    // Grown to the sides and then up and down, by laying shifted copies over each other
    let grown = seen;
    for (const along of [[1, 0], [0, 1]]) {
        const next = sheet(view.width, view.height);
        const to = next.getContext('2d');
        to.globalCompositeOperation = 'lighten';
        for (let shift = -margin; shift <= margin; shift++) to.drawImage(grown, shift * along[0], shift * along[1]);
        grown = next;
    }
    return blobOf(grown);
}

export class SceneEditor {
    showMap = false;
    chosen = null;

    // `items` and `camera` give what the settings hold; `changed` is told after every change
    // and `picked` when another item is taken
    constructor({ items, camera, size, label, changed, picked, hold }) {
        Object.assign(this, { items, camera, size, label, changed, picked, hold });
        this.svg = $('sceneStage');
    }

    get view() {
        return viewOf(this.camera(), this.size());
    }

    mount() {
        const { svg } = this;
        svg.addEventListener('contextmenu', (event) => event.preventDefault());
        // On the empty floor the camera is turned about
        svg.addEventListener('pointerdown', (down) => {
            this.pick(null);
            const camera = this.camera();
            const from = { ...camera };
            // All the way round; upside down, left and right change places
            const upright = Math.cos(from.pitch * Math.PI / 180) < 0 ? -1 : 1;
            this.#drag(down, (_, [dx, dy]) => {
                camera.yaw = from.yaw - dx * 0.25 * upright;
                camera.pitch = ((from.pitch + dy * 0.2 + 540) % 360) - 180;
            });
        });
        // Over the empty place the wheel sizes the frame about the pointer; with Shift it
        // takes the camera nearer or farther, which changes the perspective
        svg.addEventListener('wheel', (event) => {
            event.preventDefault();
            const camera = this.camera();
            const step = (event.deltaY || event.deltaX) > 0 ? 1.08 : 1 / 1.08;
            if (event.shiftKey) camera.far = Math.max(2, Math.min(8, camera.far * step));
            else {
                const { view } = this;
                const { frameX, frameY, frameW, frameH } = this.#frame();
                const [px, py] = this.#point(event);
                const pixels = view.height / frameH;
                const under = [frameX + (px - view.width / 2) / pixels, frameY + (py - view.height / 2) / pixels];
                const next = sides(frameW * step, frameH * step);
                const k = next.frameH / frameH;
                this.#setFrame(under[0] + (frameX - under[0]) * k, under[1] + (frameY - under[1]) * k, next);
            }
            this.draw();
            this.changed();
        }, { passive: false });
        svg.addEventListener('dblclick', (event) => this.#flip(event));
    }

    pick(item) {
        if (item === this.chosen) return;
        this.chosen = item;
        this.draw();
        this.picked();
    }

    // Only what is looked at moves: the frame and what stands in it stay as they are
    centreScreen() {
        const { frameX, frameY } = this.#frame();
        Object.assign(this.camera(), { screenX: frameX, screenY: frameY });
        this.draw();
        this.changed();
    }

    lookFrom([yaw, pitch]) {
        Object.assign(this.camera(), { yaw, pitch, far: pitch === CAMERA.pitch ? CAMERA.far : 4.8 });
        this.draw();
        this.changed();
    }

    #frame() {
        return { ...FRAME, ...this.camera() };
    }

    // Its middle stays over the view, so that it cannot be lost
    #setFrame(x, y, shape) {
        const inside = (v, most) => Math.max(-most, Math.min(most, v));
        Object.assign(this.camera(), { frameX: inside(x, VIEW_WIDE / 2), frameY: inside(y, 0.5), ...shape });
    }

    // The frame is dragged by its edge and pulled by its corners and sides; `sx` and `sy`
    // say which of them. The distances are those of the screen: the view under the frame
    // stands still, the picture's own measures do not
    #frameDrag(down, [sx, sy] = []) {
        const from = this.#frame();
        const unit = this.unit * from.frameH / this.view.height;
        this.#drag(down, (_, __, event) => {
            const [dx, dy] = [(event.clientX - down.clientX) * unit, (event.clientY - down.clientY) * unit];
            if (sx === undefined) {
                this.#setFrame(from.frameX + dx, from.frameY + dy, {});
                return;
            }
            const next = sides(from.frameW + sx * dx, from.frameH + sy * dy);
            // The opposite side stays
            this.#setFrame(from.frameX + sx * (next.frameW - from.frameW) / 2, from.frameY + sy * (next.frameH - from.frameH) / 2, next);
        });
    }

    #frameGrips() {
        const { view, svg, unit } = this;
        const { width, height } = view;
        const touch = globalThis.matchMedia?.('(pointer: coarse)').matches;
        const edge = svgElement('rect', { width, height, 'stroke-width': (touch ? 22 : 12) * unit, class: 'scene-frame-edge' }, svg);
        edge.addEventListener('pointerdown', (down) => this.#frameDrag(down));
        svgElement('rect', { width, height, class: 'scene-frame' }, svg);
        const side = (touch ? 20 : 12) * unit;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
            const cursor = !sx ? 'ns-resize' : !sy ? 'ew-resize' : sx === sy ? 'nwse-resize' : 'nesw-resize';
            const grip = svgElement('rect', {
                x: width * (sx + 1) / 2 - side / 2, y: height * (sy + 1) / 2 - side / 2, width: side, height: side, class: 'scene-corner', cursor,
            }, svg);
            grip.addEventListener('pointerdown', (down) => this.#frameDrag(down, [sx, sy]));
        }
    }

    #point(event) {
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(this.svg.getScreenCTM().inverse());
        return [point.x, point.y];
    }

    // A drag of the pointer: `move` is told the place on the picture and how far it has gone
    #drag(down, move) {
        down.stopPropagation();
        down.preventDefault();
        const from = this.#point(down);
        const release = this.hold();
        const go = (event) => {
            const to = this.#point(event);
            move(to, [to[0] - from[0], to[1] - from[1]], event);
            this.draw();
        };
        const up = () => {
            removeEventListener('pointermove', go);
            removeEventListener('pointerup', up);
            removeEventListener('pointercancel', up);
            this.changed();
            release();
        };
        addEventListener('pointermove', go);
        addEventListener('pointerup', up);
        addEventListener('pointercancel', up);
    }

    // Across turns the figure about, up and down tips it, with Shift to the side
    #spin(item, down) {
        const from = { turn: item.turn, lean: item.lean, side: item.side };
        const limit = (angle) => Math.max(-90, Math.min(90, angle));
        this.#drag(down, (_, [dx, dy], event) => {
            if (event.shiftKey) {
                item.side = limit(Math.round(from.side - dx * 0.4));
                return;
            }
            item.turn = ((Math.round(from.turn + dx * 0.6) + 540) % 360) - 180;
            item.lean = limit(Math.round(from.lean + dy * 0.35));
        });
    }

    // It follows the pointer at the same distance, so its size stays; with Shift it walks
    // the floor, nearer or farther
    #carry(item, down) {
        const { view } = this;
        const from = view.toView(item.pos);
        const { s } = view.project(from);
        const start = [...item.pos];
        this.#drag(down, (_, [dx, dy], event) => {
            item.pos = event.shiftKey
                ? add(start, ry([dx / s, 0, dy / s * 1.6], this.camera().yaw * Math.PI / 180))
                : view.fromView(add(from, [dx / s, -dy / s, 0]));
        });
    }

    #floor() {
        const { view, svg } = this;
        const lines = [];
        for (let i = -6; i <= 6; i++) lines.push([[i * 0.35, 0, -2.1], [i * 0.35, 0, 2.1]], [[-2.1, 0, i * 0.35], [2.1, 0, i * 0.35]]);
        for (const ends of lines) {
            const [a, b] = ends.map(view.toView);
            if (Math.max(a[2], b[2]) > view.camera.far - 0.5) continue;
            const [pa, pb] = [view.project(a), view.project(b)];
            svgElement('line', { x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, stroke: '#555', 'stroke-width': this.unit }, svg);
        }
        // A patch under each one tells where it stands
        this.items().forEach((item, index) => {
            const [x, , z] = item.pos;
            const r = 0.17 * item.scale;
            const around = Array.from({ length: 24 }, (_, i) => view.toView([x + r * Math.cos(i * Math.PI / 12), 0, z + r * Math.sin(i * Math.PI / 12)]));
            if (around.some((v) => v[2] > view.camera.far - 0.5)) return;
            const points = around.map(view.project).map((p) => `${p.x},${p.y}`).join(' ');
            svgElement('polygon', { points, fill: COLOURS[index % COLOURS.length], 'fill-opacity': 0.22 }, svg);
        });
    }

    // Each part with a dark edge, to be told apart where they cross; flat for the model
    #piece({ index, shapes }) {
        const item = this.items()[index];
        const colour = COLOURS[index % COLOURS.length];
        const group = svgElement('g', { cursor: 'move' }, this.svg);
        const edge = this.showMap ? 0 : 3 * this.unit;
        const lines = shapes.filter((shape) => shape.type === 'line');
        for (const [extra, stroke] of edge ? [[edge, EDGE], [0, colour]] : [[0, colour]]) {
            for (const { x1, y1, x2, y2, width } of lines) {
                svgElement('line', { x1, y1, x2, y2, stroke, 'stroke-width': width + extra, 'stroke-linecap': 'round' }, group);
            }
        }
        for (const shape of shapes) {
            if (shape.type === 'circle') {
                const rim = edge && !shape.eye ? { stroke: EDGE, 'stroke-width': edge / 2 } : {};
                svgElement('circle', { cx: shape.x, cy: shape.y, r: shape.r, fill: shape.eye ? '#000' : colour, ...rim }, group);
            } else if (shape.type === 'polygon') {
                const points = shape.points.map((p) => p.join(',')).join(' ');
                svgElement('polygon', { points, fill: colour, stroke: edge ? EDGE : colour, 'stroke-width': edge ? edge / 2 : 1, 'stroke-linejoin': 'round' }, group);
            }
        }
        group.addEventListener('pointerdown', (down) => {
            this.pick(item);
            // The right button turns the figure where it stands
            if (down.button === 2) this.#spin(item, down);
            else this.#carry(item, down);
        });
        group.addEventListener('wheel', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.pick(item);
            deeper(item, event.deltaY > 0 ? -0.12 : 0.12, this.view);
            this.draw();
            this.changed();
        });
    }

    #knob({ x, y }, kind, down) {
        const { unit } = this;
        // A finger needs a larger one than a mouse
        const radius = (globalThis.matchMedia?.('(pointer: coarse)').matches ? 9 : 6) * unit;
        const knob = svgElement('circle', { cx: x, cy: y, r: radius, 'stroke-width': 2 * unit, class: `scene-knob ${kind}` }, this.svg);
        knob.addEventListener('pointerdown', down);
    }

    #handles(item) {
        const { view } = this;
        if (item.kind !== 'ball') {
            // Beside the figure, clear of its name and of the top of the picture
            const chest = view.project(view.toView(add(item.pos, [0, item.kind === 'figure' ? 0.12 * item.scale : 0, 0])));
            const at = { x: chest.x + 0.36 * item.scale * chest.s, y: chest.y };
            const grip = svgElement('g', { class: 'scene-turn' }, this.svg);
            const { unit } = this;
            svgElement('circle', { cx: at.x, cy: at.y, r: 13 * unit }, grip);
            svgElement('text', { x: at.x, y: at.y + 6 * unit, 'font-size': 18 * unit }, grip).textContent = '↻';
            grip.addEventListener('pointerdown', (down) => this.#spin(item, down));
        }
        if (item.kind !== 'figure') return;
        const project = (joint) => view.project(view.toView(world(item, item.joints[joint])));
        for (const joint of HANDLES) {
            this.#knob(project(joint), 'joint', (down) => {
                const front = isFront(item, joint, this.view);
                this.#drag(down, (to) => bend(item, joint, to, front, this.view));
            });
        }
        // The head is held by its crown, so that the face stays free for the look
        const head = project(2);
        const neck = project(1);
        const length = Math.hypot(head.x - neck.x, head.y - neck.y) || 1;
        const off = [(head.x - neck.x) / length, (head.y - neck.y) / length].map((v) => v * 0.075 * item.scale * head.s);
        this.#knob({ x: head.x + off[0], y: head.y + off[1] }, 'joint', (down) => {
            const front = isFront(item, 2, this.view);
            this.#drag(down, (to) => bend(item, 2, [to[0] - off[0], to[1] - off[1]], front, this.view));
        });
        this.#knob({ x: head.x, y: head.y }, 'gaze', (down) => {
            const start = [...item.head];
            const limit = (v, most) => Math.max(-most, Math.min(most, Math.round(v)));
            this.#drag(down, (_, [dx, dy]) => {
                item.head = [limit(start[0] + dx * 0.9, 110), limit(start[1] + dy * 0.7, 60)];
            });
        });
    }

    // A double click is found by place: the first click has drawn the knobs anew
    #flip(event) {
        const item = this.chosen;
        if (item?.kind !== 'figure') return;
        const [x, y] = this.#point(event);
        const { view } = this;
        const joint = HANDLES.find((each) => {
            const at = view.project(view.toView(world(item, item.joints[each])));
            return Math.hypot(at.x - x, at.y - y) < 10 * this.unit;
        });
        if (joint === undefined) return;
        flipDepth(item, joint, view);
        this.draw();
        this.changed();
    }

    draw() {
        const { view, svg } = this;
        // The whole view fills the room there is and stands still; the frame moves over it.
        // `unit` is one pixel of the screen in the units of the picture
        const box = svg.getBoundingClientRect();
        const { base } = view;
        this.unit = 1.12 * Math.max(base.width / (box.width || base.width), base.height / (box.height || base.height));
        const width = box.width ? box.width * this.unit : base.width;
        const height = box.height ? box.height * this.unit : base.height;
        // The screen may have been moved over the view, to have the frame in its middle
        const { screenX = 0, screenY = 0 } = this.camera();
        const left = base.x + (base.width - width) / 2 + screenX * base.height;
        const top = base.y + (base.height - height) / 2 + screenY * base.height;
        svg.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);
        svg.replaceChildren();
        svgElement('rect', { x: left, y: top, width, height, fill: this.showMap ? '#000' : '#3a3a3a' }, svg);
        if (!this.showMap) this.#floor();
        const items = this.items();
        for (const piece of pieces(items, view)) this.#piece(piece);
        // What lies outside the frame will not be in the picture
        const around = `M${left} ${top}h${width}v${height}h${-width}Z M0 0h${view.width}v${view.height}h${-view.width}Z`;
        svgElement('path', { d: around, class: this.showMap ? 'scene-outside map' : 'scene-outside', 'fill-rule': 'evenodd' }, svg);
        if (this.showMap) return;
        this.#frameGrips();
        const size = 13 * this.unit;
        items.forEach((item, index) => {
            const above = item.kind === 'figure' ? outline(item, view)[1] - size : view.project(view.toView(add(item.pos, [0, 0.24 * item.scale, 0]))).y;
            const { x } = view.project(view.toView(item.pos));
            svgElement('text', { x, y: Math.max(top + size, above), 'font-size': size, class: 'scene-name', fill: COLOURS[index % COLOURS.length] }, svg).textContent = this.label(item, index);
        });
        if (items.includes(this.chosen)) this.#handles(this.chosen);
    }
}
