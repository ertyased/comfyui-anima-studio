// The opened picture under the mouse: a click shows it pixel for pixel, the wheel sizes it,
// an enlarged one is dragged about. Two fingers size it on a touch screen.

import { Fingers } from '../core/touch.js';

const MAX = 4;
const STEP = 1.2;
// The mouse may shake this much and still click
const SHAKE = 4;

// The scale after a step of the wheel; null is the picture fitted into the window
export function zoomed(scale, fit, step) {
    const next = Math.min(Math.max(MAX, fit), scale * step);
    return next <= fit * 1.001 ? null : next;
}

export function initZoom({ root, stage, image }) {
    // The share of its own size the picture is fitted at, null until it is enlarged
    let fit = null;
    let drag = null;
    let dragged = false;

    function reset() {
        fit = null;
        root.classList.remove('full');
        image.style.width = '';
    }

    // Keeps the point under the mouse where it is
    function size(step, { clientX, clientY }) {
        const from = image.getBoundingClientRect();
        if (!image.naturalWidth || !from.width) return;
        const scale = from.width / image.naturalWidth;
        const fitted = fit ?? scale;
        const next = zoomed(scale, fitted, step / (fit ? 1 : scale / fitted));
        if (next === null) {
            reset();
            return;
        }
        const at = [(clientX - from.left) / from.width, (clientY - from.top) / from.height];
        fit = fitted;
        root.classList.add('full');
        image.style.width = `${image.naturalWidth * next}px`;
        const to = image.getBoundingClientRect();
        stage.scrollLeft += to.left + at[0] * to.width - clientX;
        stage.scrollTop += to.top + at[1] * to.height - clientY;
    }

    image.addEventListener('click', (event) => {
        if (dragged) return;
        if (fit) {
            reset();
            return;
        }
        // To its own pixels, and a picture that is shown at them already twice as large
        const scale = image.getBoundingClientRect().width / image.naturalWidth;
        size(scale < 0.99 ? 1 / scale : 2, event);
    });
    stage.addEventListener('wheel', (event) => {
        event.preventDefault();
        size(event.deltaY < 0 ? STEP : 1 / STEP, event);
    }, { passive: false });
    image.addEventListener('pointerdown', (event) => {
        dragged = false;
        if (!fit || event.button !== 0) return;
        drag = [event.clientX, event.clientY];
        image.setPointerCapture(event.pointerId);
    });
    image.addEventListener('pointermove', ({ clientX, clientY }) => {
        if (!drag) return;
        const [x, y] = [clientX - drag[0], clientY - drag[1]];
        if (!dragged && Math.hypot(x, y) < SHAKE) return;
        dragged = true;
        stage.scrollLeft -= x;
        stage.scrollTop -= y;
        drag = [clientX, clientY];
    });
    for (const end of ['pointerup', 'pointercancel']) image.addEventListener(end, () => { drag = null; });

    // Two fingers size the picture about the point between them
    const fingers = new Fingers();
    let apart = 0;
    stage.addEventListener('pointerdown', (event) => {
        if (!fingers.down(event) || fingers.count !== 2) return;
        // The two fingers are no drag and no click
        drag = null;
        dragged = true;
        apart = fingers.pair.distance;
    });
    stage.addEventListener('pointermove', (event) => {
        if (!fingers.move(event) || fingers.count < 2) return;
        const { distance, x, y } = fingers.pair;
        if (apart) size(distance / apart, { clientX: x, clientY: y });
        apart = distance;
    });
    for (const end of ['pointerup', 'pointercancel']) stage.addEventListener(end, (event) => fingers.up(event));

    return { reset };
}
