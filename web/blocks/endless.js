// Endless generation: the next picture is queued when the last one has arrived, with
// the settings as they are then.

import { $ } from '../core/dom.js';
import { t } from '../i18n/index.js';

export class EndlessLoop {
    // The run it waits for and the last graph it queued; null when off
    #loop = null;

    // `generator` has problem() and generation(seed)
    constructor(studio, generator) {
        this.studio = studio;
        this.generator = generator;
        this.button = $('endless');
        this.button.addEventListener('click', () => this.toggle());
    }

    get on() {
        return Boolean(this.#loop);
    }

    // The button of the loop is shown on the generation tab and while it runs
    show() {
        this.button.hidden = !this.#loop && this.studio.values.tab !== 'generate';
        this.button.textContent = this.#loop ? t('endless.stop') : t('endless.start');
        this.button.setAttribute('aria-pressed', this.on);
    }

    toggle() {
        if (this.#loop) {
            this.stop();
            return;
        }
        this.#loop = { id: null, last: '' };
        this.show();
        this.#step();
    }

    stop() {
        if (!this.#loop) return;
        clearTimeout(this.#loop.timer);
        this.#loop = null;
        this.show();
    }

    // The user has no use for this picture: its stopping is no reason to give up
    skip(runId) {
        if (this.#loop && this.#loop.id === runId) this.#loop.skipped = runId;
    }

    // The run the loop waits for is over: go on after a success, give up otherwise
    ended(runId, success) {
        if (this.#loop?.id !== runId) return;
        this.#loop.id = null;
        if (success || this.#loop.skipped === runId) this.#step();
        else this.stop();
    }

    // Queues the next picture, one run at a time
    async #step() {
        const loop = this.#loop;
        if (!loop || loop.id || loop.busy) return;
        const { studio } = this;
        const wait = (why) => {
            studio.status(why);
            loop.timer = setTimeout(() => this.#step(), 1000);
        };
        studio.save();
        // A number being typed may not stand for anything yet
        if (studio.form.wrongField()) return wait(t('endless.waitField'));
        const problem = this.generator.problem();
        if (problem) return wait(problem);

        loop.busy = true;
        const random = studio.fields.randomSeed.checked;
        const seed = random ? studio.randomSeed() : studio.values[this.generator.varied];
        const run = await this.generator.generation(seed);
        if (loop !== this.#loop) return;
        if (!run) return this.stop();
        const key = JSON.stringify(run.pipeline.graph);
        // With a fixed seed and nothing changed ComfyUI would not draw anything new
        if (key === loop.last) {
            loop.busy = false;
            return wait(t('endless.waitChange'));
        }
        if (random) studio.setSeed(seed, this.generator.varied);
        const id = await studio.runs.send(run.pipeline, run.snapshot);
        loop.busy = false;
        // Switched off while the run was on its way: it stays, as one already queued
        if (loop !== this.#loop) return;
        if (!id) return this.stop();
        Object.assign(loop, { id, last: key });
    }
}
