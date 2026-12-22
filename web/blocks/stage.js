// The tabs that work on a picture show either it, to paint on or to look at the places
// found, or what came out of the last run.

import { $ } from '../core/dom.js';

// `worked` is told when the picture to work on is shown: a phone has it in a pane of its own
export function initStage(worked = () => {}) {
    const [work, result] = [$('viewWork'), $('viewResult')];
    const show = (made) => {
        document.body.classList.toggle('show-result', made);
        work.setAttribute('aria-pressed', !made);
        result.setAttribute('aria-pressed', made);
    };
    work.addEventListener('click', () => show(false));
    result.addEventListener('click', () => show(true));
    return { work: () => { show(false); worked(); }, result: () => show(true) };
}
