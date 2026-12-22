// The runs of this tab: queueing them, following them and taking them back. What a
// finished run means is told by whoever listens.

import { newId } from '../core/id.js';
import { addPending, loadPending, removePending } from './pending.js';
import { t } from '../i18n/index.js';
import { locateLoaders } from '../pipelines/pipeline.js';
import { presence } from './presence.js';

// Catches up on runs whose events were lost
const COLLECT_MS = 10000;
const ENDED = ['execution_success', 'execution_error', 'execution_interrupted'];

export class Runs {
    // Runs whose request has not been answered yet: ComfyUI does not know them
    #posting = new Set();
    // The run ComfyUI is drawing now: its previews do not name it
    #drawing = null;
    #progress = null;
    // Counts the presses of "stop all", so that loops still sending stop
    #stops = 0;

    // `listener` has: status(text), queueChanged(), progress(run, id, stage, data),
    // result(run, history, id), lost(id), idle(type)
    constructor(api, listener) {
        this.api = api;
        this.listener = listener;
        // What a closed tab has queued is free to be taken over
        this.openTabs = presence(api.clientId);
    }

    follow() {
        this.api.connect((message) => this.#message(message), () => this.collect(), (picture) => this.#preview(picture));
        setInterval(() => this.collect(), COLLECT_MS);
    }

    // The waiting runs of this tab and of tabs that are gone
    async #own() {
        const others = Object.values(loadPending()).some(({ owner }) => owner && owner !== this.api.clientId);
        // Read after the answers: a run may have been queued or finished meanwhile
        const open = others ? await this.openTabs() : () => false;
        return Object.entries(loadPending())
            .filter(([, { owner }]) => !owner || owner === this.api.clientId || !open(owner));
    }

    async #idsOf(which) {
        return (await this.#own()).filter(([, run]) => which(run)).map(([id]) => id);
    }

    // `pipeline` is queued; `snapshot` says what it was made with and, for runs that are
    // not pictures of the gallery, where the result goes. False if ComfyUI refused it
    async send(pipeline, snapshot) {
        // Our own id, so that events of an instantly finished run are not missed
        const id = newId();
        locateLoaders(pipeline.graph, this.listed?.());
        addPending(id, { kind: pipeline.kind, ...snapshot, stages: pipeline.stages, owner: this.api.clientId,
            sentFrom: this.listener.tab?.() });
        this.#posting.add(id);
        const preview = this.listener.wantsPreview?.();
        const extra = {
            // SaveImage writes these into the file, so that the settings stay with the picture
            ...(snapshot.seed !== undefined && { extra_pnginfo: { anima_studio: snapshot } }),
            // Asked for run by run, so that ComfyUI needs no option of its own
            ...(preview && { preview_method: preview, anima_studio_preview_every: this.listener.previewEvery?.() }),
        };
        try {
            const response = await this.api.post('/prompt', {
                prompt: pipeline.graph,
                client_id: this.api.clientId,
                prompt_id: id,
                ...(Object.keys(extra).length && { extra_data: extra }),
            });
            if (response.ok) return id;

            removePending(id);
            const result = await response.json();
            const details = Object.values(result.node_errors ?? {})
                .flatMap((node) => node.errors.map((error) => `${node.class_type}: ${error.message} ${error.details}`));
            this.listener.status(t('common.error', { message: details.join('; ') || result.error?.message }));
        } catch (error) {
            removePending(id);
            this.listener.status(t('runs.noAnswer', { error: error.message }));
        } finally {
            this.#posting.delete(id);
            this.listener.queueChanged();
        }
        return false;
    }

    // A check that is true once "stop all" has been pressed after this call
    series() {
        const before = this.#stops;
        return () => this.#stops !== before;
    }

    // One run of many: not sent, or taken back, once the series is called off
    async sendUnless(calledOff, pipeline, snapshot) {
        if (calledOff()) return false;
        const id = await this.send(pipeline, snapshot);
        if (id && calledOff()) {
            await this.takeBack([id]);
            return false;
        }
        return id;
    }

    // Takes runs back: out of the queue, and stopped if one is being drawn
    async takeBack(ids) {
        if (!ids.length) return;
        ids.forEach(removePending);
        await this.api.unqueue(ids);
        await Promise.all(ids.map((id) => this.api.interrupt(id)));
    }

    async takeBackWhere(which) {
        await this.takeBack(await this.#idsOf(which));
        this.listener.queueChanged();
    }

    // Only the runs of this page; generations started elsewhere keep going
    async stopAll() {
        this.#stops++;
        // Whatever has already finished is kept
        await this.collect();
        await this.takeBack(await this.#idsOf(() => true));
    }

    // The run of this page that is being drawn, undefined without one
    async drawn() {
        const { queue_running } = await this.api.queue();
        const own = new Set(await this.#idsOf(() => true));
        return queue_running.find((item) => own.has(item[1]))?.[1];
    }

    // Takes a finished run from ComfyUI; false while ComfyUI has no result for it
    async #finish(id) {
        const history = await this.api.history(id);
        const run = loadPending()[id];
        if (!history || !run) return false;
        removePending(id);
        this.listener.result(run, history, id);
        return true;
    }

    async collect() {
        const ids = (await this.#idsOf(() => true)).filter((id) => !this.#posting.has(id));
        if (!ids.length) return;
        // The queue is read first: a run leaves it only once it is in the history
        const queued = await this.api.queued();
        for (const id of ids) {
            if (queued.has(id) || await this.#finish(id) || !(id in loadPending())) continue;
            removePending(id);
            this.listener.lost(id);
        }
    }

    // Only of a run of this page that is still waited for
    #preview(picture) {
        const run = loadPending()[this.#drawing];
        if (run) this.listener.preview?.(this.#drawing, picture, this.#progress, run.sentFrom);
    }

    #message({ type, data }) {
        // ComfyUI tells everyone when its queue changes or a run begins
        if (type === 'status' || type === 'execution_start') this.listener.queueChanged();
        const run = loadPending()[data?.prompt_id];
        if (!run) return;

        if (type === 'executing' || type === 'progress') this.#drawing = data.prompt_id;
        // Its preview comes right after
        if (type === 'progress') this.#progress = data;
        const stage = run.stages?.of[data.node];
        if (type === 'executing' && data.node) this.listener.progress(run, data.prompt_id, stage);
        else if (type === 'progress') this.listener.progress(run, data.prompt_id, stage, data);
        else if (ENDED.includes(type)) {
            // The result may reach the history a moment after the event
            this.#finish(data.prompt_id).then((done) => {
                if (!done) setTimeout(() => this.collect(), 1000);
                // The last of the runs of the page is over
                else if (!Object.keys(loadPending()).length) this.listener.idle(type);
            });
        }
    }
}
