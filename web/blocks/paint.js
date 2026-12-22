// The brush of the inpaint tab: the place to redraw is painted over the picture, either
// as a mask or in colours, as a sketch of what should be there.
// Strokes are kept in pixels of the picture: { size, erase, color, alpha, soft, points: [[x, y]] };
// with `rect` the two points are opposite corners of a filled rectangle.

import { fetchFile } from '../comfy/api.js';
import { Fingers } from '../core/touch.js';

const PINK = '#ff3399';

// Masks found by words lie under the strokes as stencils: white on black pictures, loaded
// once and tinted with whatever colour a layer asks for
const stencils = new Map();
const tinted = new Map();

async function loadStencil(file, url) {
    if (stencils.has(file)) return;
    const image = new Image();
    image.src = url;
    await image.decode();
    stencils.set(file, image);
}

function stencilOf(file, color) {
    const image = stencils.get(file);
    if (!image) return null;
    const key = `${file} ${color}`;
    if (!tinted.has(key)) {
        const made = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
        const paper = made.getContext('2d', { willReadFrequently: true });
        paper.drawImage(image, 0, 0);
        const pixels = paper.getImageData(0, 0, made.width, made.height);
        for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = pixels.data[i];
        paper.putImageData(pixels, 0, 0);
        paper.globalCompositeOperation = 'source-in';
        paper.fillStyle = color;
        paper.fillRect(0, 0, made.width, made.height);
        tinted.set(key, made);
    }
    return tinted.get(key);
}

// Each layer takes the strokes that concern it, with the colour they get there
export const sketchStrokes = (strokes) => strokes.filter((stroke) => stroke.color || stroke.erase);
export const markStrokes = (strokes) => strokes.filter((stroke) => !stroke.color);
export const hasSketch = (strokes) => strokes.some((stroke) => stroke.color);
// How far the soft edge of a stroke reaches beyond its width
export const blurOf = ({ size, soft = 0 }) => Math.round(size * soft * 0.25);

// `colorOf` gives the colour of a stroke; without `erased` the eraser takes paint away.
// The mask takes strokes `solid`: as wide as their soft edge reaches
export function drawStrokes(context, strokes, colorOf, erased, solid) {
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const stroke of strokes) {
        const { size, erase, points } = stroke;
        context.globalCompositeOperation = erase && !erased ? 'destination-out' : 'source-over';
        context.strokeStyle = erase ? erased ?? PINK : colorOf(stroke);
        const blur = erase ? 0 : blurOf(stroke);
        context.lineWidth = solid ? size + 2 * blur : size;
        context.filter = blur && !solid ? `blur(${blur}px)` : 'none';
        context.globalAlpha = (!erase && !solid && stroke.alpha) || 1;
        if (stroke.stencil) {
            const layer = stencilOf(stroke.stencil, context.strokeStyle);
            if (layer) context.drawImage(layer, 0, 0);
            continue;
        }
        if (stroke.rect) {
            const [[x0, y0], [x1, y1]] = [points[0], points.at(-1)];
            context.fillStyle = context.strokeStyle;
            context.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
            continue;
        }
        context.beginPath();
        context.moveTo(...points[0]);
        // A single point still leaves a dot
        for (const point of points.length > 1 ? points.slice(1) : points) context.lineTo(...point);
        context.stroke();
    }
    context.globalCompositeOperation = 'source-over';
    context.filter = 'none';
    context.globalAlpha = 1;
}

const hex = (rgb) => `#${[...rgb].slice(0, 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`;

export function initPaint({
    area, stage, view, fit, picture, sketch, canvas, cursor, brush, color, alpha, softness, sketching, picker, eraser, undo, clear,
    getImage, getUrl, getStrokes, isShown, onChange,
    // 'paint' draws strokes, 'rect' rectangles, 'view' only moves the picture about
    mode = () => 'paint',
}) {
    const context = canvas.getContext('2d');
    const colors = sketch.getContext('2d');
    let stroke = null;
    // How the picture is shown within its frame: scale and shift in screen pixels
    let zoomed = { zoom: 1, x: 0, y: 0 };
    let panning = null;
    // Two fingers size and move the picture; the second one takes back the stroke the first began
    const fingers = new Fingers();
    let pinching = null;
    let space = false;
    let shown = '';
    // Strokes taken back, to be given again
    let undone = [];

    // Stencils among the strokes are brought in; true if any was not there yet
    async function loaded() {
        const missing = getStrokes().filter((one) => one.stencil && !stencils.has(one.stencil));
        await Promise.all(missing.map((one) => loadStencil(one.stencil, getUrl(one.stencil))));
        return missing.length > 0;
    }

    function look(zoom, x, y) {
        const { width, height } = stage.getBoundingClientRect();
        const inside = (value, side) => Math.min(0, Math.max(side * (1 - zoom), value));
        zoomed = { zoom, x: inside(x, width), y: inside(y, height) };
        view.style.transform = `translate(${zoomed.x}px, ${zoomed.y}px) scale(${zoom})`;
        fit.hidden = zoom === 1;
    }

    stage.addEventListener('wheel', (event) => {
        event.preventDefault();
        const box = stage.getBoundingClientRect();
        const [px, py] = [event.clientX - box.left, event.clientY - box.top];
        const zoom = Math.min(10, Math.max(1, zoomed.zoom * Math.exp(-event.deltaY * 0.0015)));
        const grown = zoom / zoomed.zoom;
        // The point under the pointer stays where it is
        look(zoom, px - (px - zoomed.x) * grown, py - (py - zoomed.y) * grown);
        showCursor(event);
    }, { passive: false });
    fit.addEventListener('click', () => look(1, 0, 0));

    function redraw() {
        // A stencil that is gone leaves its place unmarked
        loaded().then((more) => more && redraw()).catch(() => {});
        context.clearRect(0, 0, canvas.width, canvas.height);
        drawStrokes(context, markStrokes(getStrokes()), () => PINK);
        colors.clearRect(0, 0, sketch.width, sketch.height);
        drawStrokes(colors, sketchStrokes(getStrokes()), (one) => one.color);
    }

    // The colour of the picture, with the sketch on it, at a point
    function pick([x, y]) {
        const dot = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
        const paper = dot.getContext('2d', { willReadFrequently: true });
        paper.drawImage(picture, -x, -y);
        paper.drawImage(sketch, -x, -y);
        color.value = hex(paper.getImageData(0, 0, 1, 1).data);
        color.dispatchEvent(new Event('input', { bubbles: true }));
        picker.checked = false;
        sketching.checked = true;
    }

    function render() {
        const image = getImage();
        area.hidden = !image || !isShown();
        if (area.hidden) return;
        const url = getUrl(image.file);
        if (picture.getAttribute('src') !== url) picture.src = url;
        if (shown !== url) {
            shown = url;
            undone = [];
            look(1, 0, 0);
        }
        Object.assign(canvas, { width: image.width, height: image.height });
        Object.assign(sketch, { width: image.width, height: image.height });
        stage.style.aspectRatio = `${image.width} / ${image.height}`;
        // As large as fits the column and most of the window height
        stage.style.width = `min(100%, ${(70 * image.width) / image.height}vh)`;
        redraw();
    }

    const at = (event) => {
        const box = canvas.getBoundingClientRect();
        return [(event.clientX - box.left) * (canvas.width / box.width), (event.clientY - box.top) * (canvas.height / box.height)]
            .map(Math.round);
    };

    function showCursor(event) {
        const size = Number(brush.value) * (canvas.getBoundingClientRect().width / canvas.width);
        // The cursor stands on the frame, which does not move with the zoom
        const frame = stage.getBoundingClientRect();
        Object.assign(cursor.style, {
            width: `${size}px`,
            height: `${size}px`,
            left: `${event.clientX - frame.left}px`,
            top: `${event.clientY - frame.top}px`,
        });
        cursor.hidden = mode() !== 'paint';
    }

    function pinch() {
        const { distance, x, y } = fingers.pair;
        const box = stage.getBoundingClientRect();
        const zoom = Math.min(10, Math.max(1, pinching.zoom * distance / pinching.distance));
        const grown = zoom / pinching.zoom;
        // The point between the fingers stays between them
        look(zoom, x - box.left - (pinching.x0 - box.left - pinching.x) * grown, y - box.top - (pinching.y0 - box.top - pinching.y) * grown);
    }

    canvas.addEventListener('pointerdown', (event) => {
        if (fingers.down(event)) {
            canvas.setPointerCapture(event.pointerId);
            if (fingers.count === 2) {
                const begun = getStrokes().indexOf(stroke);
                if (stroke && begun >= 0) getStrokes().splice(begun, 1);
                stroke = null;
                redraw();
                const { distance, x, y } = fingers.pair;
                pinching = { ...zoomed, distance, x0: x, y0: y };
            }
            if (fingers.count > 1) return;
        }
        // The middle button, or the left one with Space held, moves the zoomed picture
        if (event.button === 1 || (event.button === 0 && (space || mode() === 'view'))) {
            event.preventDefault();
            canvas.setPointerCapture(event.pointerId);
            panning = { x: event.clientX - zoomed.x, y: event.clientY - zoomed.y };
            return;
        }
        // The right button erases without switching the eraser on
        if (mode() === 'view' || (event.button !== 0 && event.button !== 2)) return;
        if (event.button === 0 && (picker.checked || event.altKey)) {
            pick(at(event));
            return;
        }
        canvas.setPointerCapture(event.pointerId);
        const erase = eraser.checked || event.button === 2;
        stroke = { size: Number(brush.value), erase, points: [at(event)] };
        if (mode() === 'rect') {
            stroke.rect = true;
        } else if (!erase && sketching.checked) {
            Object.assign(stroke, { color: color.value, alpha: Number(alpha.value), soft: Number(softness.value) });
        }
        getStrokes().push(stroke);
        undone = [];
        redraw();
    });
    canvas.addEventListener('pointermove', (event) => {
        if (fingers.move(event) && pinching && fingers.count >= 2) {
            pinch();
            return;
        }
        showCursor(event);
        // A release that never came: a menu or another window took it
        if (!event.buttons) finish();
        if (panning) look(zoomed.zoom, event.clientX - panning.x, event.clientY - panning.y);
        if (!stroke) return;
        // A rectangle has two corners only
        if (stroke.rect) stroke.points[1] = at(event);
        else stroke.points.push(at(event));
        redraw();
    });
    const finish = () => {
        panning = null;
        if (!stroke) return;
        stroke = null;
        onChange();
    };
    const lifted = (event) => {
        fingers.up(event);
        if (fingers.count < 2) pinching = null;
        finish();
    };
    canvas.addEventListener('pointerup', lifted);
    canvas.addEventListener('pointercancel', lifted);
    canvas.addEventListener('pointerleave', () => {
        cursor.hidden = true;
    });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    function back() {
        const last = getStrokes().pop();
        if (last) undone.push(last);
        redraw();
        onChange();
    }
    function forward() {
        const next = undone.pop();
        if (!next) return;
        getStrokes().push(next);
        redraw();
        onChange();
    }
    // The brush grows and shrinks by about a fifth
    function resize(by) {
        const size = Number(brush.value);
        const next = by > 0 ? Math.max(size + 2, size * 1.2) : Math.min(size - 2, size / 1.2);
        brush.value = Math.round(Math.min(Number(brush.max) || next, Math.max(Number(brush.min) || 1, next)));
        brush.dispatchEvent(new Event('input', { bubbles: true }));
    }
    undo.addEventListener('click', back);
    clear.addEventListener('click', () => {
        getStrokes().length = 0;
        redraw();
        onChange();
    });
    // What is let go in another window is not heard of
    window.addEventListener('blur', () => {
        space = false;
        finish();
    });
    const typing = (target) => target.matches('textarea, input[type=text], input[type=number]');
    document.addEventListener('keyup', (event) => {
        if (event.code === 'Space') space = false;
    });
    document.addEventListener('keydown', (event) => {
        if (area.hidden || typing(event.target)) return;
        if (event.code === 'Space') {
            // Otherwise the page scrolls, or the focused button is pressed
            event.preventDefault();
            space = true;
        }
        const command = event.ctrlKey || event.metaKey;
        const size = { BracketLeft: -1, BracketRight: 1 }[event.code];
        if (size && !command) {
            event.preventDefault();
            resize(size);
        }
        // Ctrl+Z of a text field is its own
        if (command && !event.target.matches?.('input, textarea')) {
            if (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey)) {
                event.preventDefault();
                forward();
            } else if (event.code === 'KeyZ') {
                event.preventDefault();
                back();
            }
        }
    });

    // A canvas of the size of the picture
    const paperOf = ({ width, height }) => Object.assign(document.createElement('canvas'), { width, height });
    const asFile = (made) => new Promise((done) => made.toBlob(done));

    return {
        render,
        // The picture with the sketch painted on it; null if there is no sketch
        async sketched() {
            if (!hasSketch(getStrokes())) return null;
            const made = paperOf(getImage());
            const paper = made.getContext('2d');
            const original = await createImageBitmap(await fetchFile(getUrl(getImage().file)));
            paper.drawImage(original, 0, 0);
            const layer = paperOf(getImage());
            drawStrokes(layer.getContext('2d'), sketchStrokes(getStrokes()), (one) => one.color);
            paper.drawImage(layer, 0, 0);
            return asFile(made);
        },
        // White where the picture is to be redrawn, black elsewhere; null if nothing is painted
        async mask() {
            await loaded();
            const made = paperOf(getImage());
            const paper = made.getContext('2d', { willReadFrequently: true });
            paper.fillStyle = '#000';
            paper.fillRect(0, 0, made.width, made.height);
            drawStrokes(paper, getStrokes(), () => '#fff', '#000', true);
            const { data } = paper.getImageData(0, 0, made.width, made.height);
            if (!data.some((value, i) => i % 4 === 0 && value > 127)) return null;
            return asFile(made);
        },
    };
}
