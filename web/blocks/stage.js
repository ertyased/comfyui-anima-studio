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
    // A picture that arrives while something is dragged waits for the pointer to be let go:
    // the view would change under the hand
    let held = false;
    let waiting = false;
    return {
        work: () => { waiting = false; show(false); worked(); },
        result: () => {
            if (held) waiting = true;
            else show(true);
        },
        hold: () => {
            held = true;
            return () => {
                held = false;
                if (waiting) show(true);
                waiting = false;
            };
        },
    };
}
