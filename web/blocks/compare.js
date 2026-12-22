import { Fingers } from '../core/touch.js';
import { t } from '../i18n/index.js';
import { zoomed } from './zoom.js';

const STEP = 1.2;
// Comparing pictures: a grid of variants, and before against after a rework.

export function initGridView({ view, title, cells, close, getGrid, onClose, onPick }) {
    function render() {
        const grid = getGrid();
        view.hidden = !grid;
        if (!grid) return;
        title.textContent = t('grid.title', { title: grid.title });
        cells.replaceChildren(...grid.cells.map(({ label, entry }) => {
            const cell = document.createElement('figure');
            const picture = entry
                ? Object.assign(document.createElement('img'), { src: entry.url, alt: label })
                : Object.assign(document.createElement('div'), { textContent: '…' });
            if (entry) picture.addEventListener('click', (event) => onPick(entry, event));
            cell.append(picture, Object.assign(document.createElement('figcaption'), { textContent: label }));
            return cell;
        }));
    }

    close.addEventListener('click', onClose);
    return { render };
}

export function initBeforeAfter({ panel, stage, before, after, slider, full, close, onError, onChange }) {
    const split = () => {
        after.style.clipPath = `inset(0 0 0 ${slider.value}%)`;
        stage.style.setProperty('--split', `${slider.value}%`);
    };
    // The share of their own size the pictures are shown at, null while they fit the window
    let scale = null;
    // Fitted, the width goes to the box, so that the slider is as wide as the picture;
    // enlarged, to the pictures, which are scrolled about
    const size = () => {
        const { naturalWidth: width, naturalHeight: height } = after;
        if (!width) return;
        const scroll = stage.parentElement;
        const box = scroll.parentElement;
        const shown = full.checked ? 1 : scale;
        box.style.width = shown ? '100%' : `min(100%, calc((100vh - var(--below)) * ${width / height}))`;
        box.classList.toggle('full', Boolean(shown));
        stage.style.width = shown ? `${width * shown}px` : '';
        stage.style.aspectRatio = `${width} / ${height}`;
    };
    // Keeps the point under the mouse where it is
    const sizeBy = (step, { clientX, clientY }) => {
        const from = stage.getBoundingClientRect();
        if (!after.naturalWidth || !from.width) return;
        const current = from.width / after.naturalWidth;
        const fitted = scale ?? (full.checked ? Math.min(1, stage.parentElement.clientWidth / after.naturalWidth) : current);
        const next = zoomed(current, fitted, step);
        const at = [(clientX - from.left) / from.width, (clientY - from.top) / from.height];
        full.checked = false;
        scale = next;
        size();
        const to = stage.getBoundingClientRect();
        stage.parentElement.scrollLeft += to.left + at[0] * to.width - clientX;
        stage.parentElement.scrollTop += to.top + at[1] * to.height - clientY;
    };
    stage.addEventListener('wheel', (event) => {
        event.preventDefault();
        sizeBy(event.deltaY < 0 ? STEP : 1 / STEP, event);
    }, { passive: false });
    stage.addEventListener('contextmenu', (event) => event.preventDefault());
    // The border can be dragged on the picture itself
    const drag = (event) => {
        const { left, width } = stage.getBoundingClientRect();
        slider.value = (100 * (event.clientX - left)) / width;
        split();
    };
    const move = (dx, dy) => {
        stage.parentElement.scrollLeft -= dx;
        stage.parentElement.scrollTop -= dy;
    };
    const fingers = new Fingers();
    // Where the pictures are held by the middle or right button, and how far apart two fingers were
    let held = null;
    let apart = null;
    stage.addEventListener('pointerdown', (event) => {
        if (fingers.down(event) && fingers.count === 2) {
            apart = fingers.pair;
            return;
        }
        if (event.button > 2) return;
        event.preventDefault();
        stage.setPointerCapture(event.pointerId);
        if (event.button === 0) drag(event);
        else held = [event.clientX, event.clientY];
    });
    stage.addEventListener('pointermove', (event) => {
        if (fingers.move(event) && fingers.count > 1) {
            const now = fingers.pair;
            if (apart) {
                sizeBy(now.distance / apart.distance, { clientX: now.x, clientY: now.y });
                move(now.x - apart.x, now.y - apart.y);
            }
            apart = now;
            return;
        }
        if (!stage.hasPointerCapture(event.pointerId) || apart) return;
        if (!held) {
            drag(event);
            return;
        }
        move(event.clientX - held[0], event.clientY - held[1]);
        held = [event.clientX, event.clientY];
    });
    for (const end of ['pointerup', 'pointercancel']) {
        stage.addEventListener(end, (event) => {
            fingers.up(event);
            held = null;
            if (!fingers.count) apart = null;
        });
    }
    const hide = () => {
        panel.hidden = true;
        onChange();
    };

    slider.addEventListener('input', split);
    full.addEventListener('change', () => {
        scale = null;
        size();
    });
    after.addEventListener('load', size);
    before.addEventListener('error', () => {
        if (panel.hidden) return;
        hide();
        onError(t('compare.sourceGone'));
    });
    close.addEventListener('click', hide);
    document.addEventListener('keydown', (event) => event.key === 'Escape' && hide());

    return {
        open(sourceUrl, resultUrl) {
            before.src = sourceUrl;
            after.src = resultUrl;
            slider.value = 50;
            full.checked = false;
            scale = null;
            panel.hidden = false;
            size();
            split();
            onChange();
        },
        close: hide,
        shown: () => !panel.hidden,
    };
}
