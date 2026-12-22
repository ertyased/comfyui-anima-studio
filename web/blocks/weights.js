// Ctrl with the arrows or the wheel changes the weight of the words chosen in a prompt;
// on a touch screen two buttons by the field do it.

import { STEP, weigh } from '../data/weights.js';
import { t } from '../i18n/index.js';

// The fields that hold other things than prompts
const OTHER = '#ownTags, #downloadUrl';
// How far the wheel turns for one step: a notch is 100, a touchpad sends crumbs
const NOTCH = 50;

const prompt = (target) => target.matches?.('textarea') && !target.matches(OTHER) && !target.readOnly && !target.disabled;

function change(field, delta) {
    const edit = weigh(field.value, field.selectionStart, field.selectionEnd, delta);
    if (!edit) return;
    field.setSelectionRange(edit.from, edit.to);
    // The list of tags must not open for this
    field.dataset.weighing = 'true';
    // Written as typed text, so Ctrl+Z takes it back
    if (!document.execCommand('insertText', false, edit.insert)) {
        field.setRangeText(edit.insert);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    delete field.dataset.weighing;
    field.setSelectionRange(edit.start, edit.end);
}

// Where a finger has no Ctrl: while words are chosen in a prompt, a heavier and a lighter button stand in its corner
function mountButtons() {
    const bar = Object.assign(document.createElement('div'), { id: 'weightBar', hidden: true });
    for (const [text, delta, label] of [['−', -STEP, 'weights.less'], ['+', STEP, 'weights.more']]) {
        const button = Object.assign(document.createElement('button'), { type: 'button', textContent: text, title: t(label) });
        button.setAttribute('aria-label', t(label));
        // The field keeps its focus and its chosen words
        button.addEventListener('pointerdown', (event) => event.preventDefault());
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', () => change(document.activeElement, delta));
        bar.append(button);
    }
    document.body.append(bar);
    const place = () => {
        const field = document.activeElement;
        bar.hidden = !prompt(field) || field.selectionStart === field.selectionEnd;
        if (bar.hidden) return;
        const { right, bottom } = field.getBoundingClientRect();
        Object.assign(bar.style, { left: `${Math.max(4, right - 104)}px`, top: `${Math.max(4, bottom - 52)}px` });
    };
    document.addEventListener('selectionchange', place);
    document.addEventListener('focusout', () => setTimeout(place));
    addEventListener('scroll', place, { capture: true, passive: true });
}

export function mountWeights(root) {
    if (globalThis.matchMedia?.('(pointer: coarse)').matches) mountButtons();
    root.addEventListener('keydown', (event) => {
        const delta = { ArrowUp: STEP, ArrowDown: -STEP }[event.key];
        if (!delta || !(event.ctrlKey || event.metaKey) || event.altKey || !prompt(event.target)) return;
        event.preventDefault();
        change(event.target, delta);
    });
    // Only over the field being written in; elsewhere Ctrl and the wheel still zoom the page
    let turned = 0;
    root.addEventListener('wheel', (event) => {
        if (!(event.ctrlKey || event.metaKey) || !prompt(event.target) || event.target !== document.activeElement) return;
        event.preventDefault();
        // Lines instead of pixels (Firefox) count as a whole notch
        turned += event.deltaMode ? Math.sign(event.deltaY) * NOTCH : event.deltaY;
        if (Math.abs(turned) < NOTCH) return;
        change(event.target, turned < 0 ? STEP : -STEP);
        turned = 0;
    }, { passive: false });
}
