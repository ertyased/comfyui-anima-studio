// The files of models the studio uses: what is found, what is missing, and a button to
// download each. A notice at the top of the generating pages offers it at first use.

import { $, element } from '../core/dom.js';
import { componentServer } from '../comfy/components.js';
import { t } from '../i18n/index.js';
import { KINDS } from './reference.js';

// The pages that need the models
const WORKING = ['generate', 'canvas', 'i2i', 'upscale', 'detail', 'inpaint', 'scene'];
const POLL_MS = 1500;

const sizeText = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} ${t('unit.gb')}` : `${Math.round(bytes / 1e6)} ${t('unit.mb')}`);

// The weights that do nothing without the LLLite nodes
const LLLITE = ['control', 'canvas', 'inpaint', 'scene'];

// What to say of one file now. `chosen`: another file the settings name in its place
export function stateOf(item, job, chosen = false) {
    if (item.present) return { state: 'present', text: t('components.present') };
    if (chosen) return { state: 'present', text: t('components.chosen') };
    if (job?.state === 'waiting') return { state: 'loading', text: t('download.state.waiting') };
    if (job?.state === 'loading') {
        const percent = job.total ? Math.floor((100 * job.done) / job.total) : 0;
        return { state: 'loading', text: t('components.loading', { percent }) };
    }
    if (job?.state === 'error') return { state: 'error', text: t(job.error, job.errorParams) };
    return { state: 'missing', text: item.required ? t('components.missing') : t('components.optional') };
}

export class Components {
    #data = null;
    #timer = null;
    // Something was downloaded: ComfyUI lists it, but the page has not asked yet
    #arrived = false;
    #seenBusy = false;
    // The folder chosen for a download, by its place in the list, by the id of the component
    #folders = new Map();
    // Told after each look at the files
    watchers = [];

    constructor(studio) {
        this.studio = studio;
    }

    mount() {
        $('missingGet').addEventListener('click', () => (this.#arrived ? location.reload() : this.#getRequired()));
        $('missingSee').addEventListener('click', () => this.studio.preferences.open());
        return this.refresh();
    }

    async refresh() {
        clearTimeout(this.#timer);
        try {
            this.#data = await componentServer.list();
        } catch {
            // A server without the route: nothing to offer
            this.#data = null;
        }
        const busy = this.#data?.jobs.some((job) => ['waiting', 'loading'].includes(job.state));
        if (busy) this.#seenBusy = true;
        else if (this.#seenBusy) this.#arrived = true;
        this.#draw();
        if (busy) this.#timer = setTimeout(() => this.refresh(), POLL_MS);
    }

    // The tab has changed: the notice is for the pages that generate
    show() {
        this.#drawNotice();
    }

    // The settings have named other files
    redraw() {
        if (this.#data) this.#draw();
    }

    // The encoder and the VAE of the settings stand in for the ones of the list, and any
    // model of Anima that ComfyUI offers for the one of the list
    // What to say of one file of the list now, null if the server has not told of it
    stateOf(id) {
        const item = this.#data?.items.find((each) => each.id === id);
        return item ? stateOf(item, this.#job(id), this.#chosen(item)) : null;
    }

    async start(id) {
        try {
            await componentServer.download(id, this.#folders.get(id));
        } catch (error) {
            this.studio.status(error.message);
        }
        await this.refresh();
    }

    #chosen(item) {
        const { fields, capabilities } = this.studio;
        if (item.role === 'model') return (capabilities.models ?? []).some((name) => /anima/i.test(name));
        // A Turbo model of its own, or a Turbo LoRA, does the same
        if (item.role === 'turbo') return [...(capabilities.models ?? []), ...(capabilities.loraFiles ?? [])].some((name) => /turbo/i.test(name));
        return (item.role === 'encoder' && fields.clipModel.value !== '') || (item.role === 'vae' && fields.vaeModel.value !== '');
    }

    #missing() {
        return this.#data?.items.filter((item) => item.required && !item.present && !this.#chosen(item)) ?? [];
    }

    #job(id) {
        return this.#data.jobs.find((job) => job.id === id);
    }

    #draw() {
        const list = $('componentList');
        if (!this.#data) {
            list.replaceChildren(element('p', { className: 'hint', textContent: t('net.restart') }));
            this.#drawNotice();
            return;
        }
        // Of the character references only the chosen one is offered
        const chosen = KINDS[this.studio.values.refKind]?.component;
        const others = Object.values(KINDS).map((kind) => kind.component).filter((component) => component !== chosen);
        const items = this.#data.items.filter((item) => !others.includes(item.role));
        const rows = items.map((item) => this.#row(item));
        // The ones that turn on one feature each stand apart from what generating needs
        const first = items.findIndex((item) => !item.required);
        if (first >= 0) rows.splice(first, 0, element('b', { className: 'component-group', textContent: t('components.optionalTitle') }));
        list.replaceChildren(...rows);
        this.#drawNotice();
        for (const told of this.watchers) told();
    }

    #row(item) {
        const job = this.#job(item.id);
        const { state, text } = stateOf(item, job, this.#chosen(item));
        const row = element('div', { className: `component ${state}` });
        const name = element('div', { className: 'component-name' });
        const about = [item.file, sizeText(item.size), item.licence].filter(Boolean).join(', ');
        name.append(element('b', { textContent: t(`component.${item.role}`) }), element('span', { className: 'hint', textContent: ` ${about}` }));
        if (LLLITE.includes(item.role) && !this.studio.capabilities.hasLllite) {
            name.append(element('p', { className: 'hint', textContent: t('components.needsLllite') }));
        }
        const note = element('span', { className: 'component-state', textContent: text });
        row.append(name, note);
        if (state === 'missing' || state === 'error') {
            const get = element('button', { type: 'button', textContent: t('components.get') });
            get.addEventListener('click', () => this.start(item.id));
            row.append(get);
            if (item.folders?.length) row.append(this.#folderChoice(item));
            const own = this.#ownFile(item);
            if (own) row.append(own);
        } else if (state === 'loading') {
            const stop = element('button', { type: 'button', textContent: t('common.cancel') });
            stop.addEventListener('click', async () => {
                await componentServer.cancel(item.id).catch(() => {});
                this.refresh();
            });
            row.append(stop);
        }
        return row;
    }

    #folderChoice(item) {
        const named = item.folders.findIndex((path) => path.split(/[\\/]/).pop() === item.folder);
        const select = element('select', { className: 'component-folder', title: t('components.folder') });
        select.append(...item.folders.map((path, index) => element('option', { value: index, textContent: path })));
        select.value = this.#folders.get(item.id) ?? Math.max(named, 0);
        select.addEventListener('change', () => this.#folders.set(item.id, Number(select.value)));
        return select;
    }

    // The encoder and the VAE may be there under another name: one of the settings' lists
    #ownFile(item) {
        const field = this.studio.fields[{ encoder: 'clipModel', vae: 'vaeModel' }[item.role]];
        const files = [...field?.options ?? []].filter((option) => option.value);
        if (!files.length) return null;
        const select = element('select', { className: 'component-own' });
        select.append(element('option', { value: '', textContent: t('components.own') }),
            ...files.map((option) => element('option', { value: option.value, textContent: option.value })));
        select.addEventListener('change', () => {
            field.value = select.value;
            for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
        });
        return select;
    }

    #drawNotice() {
        const wanted = this.#missing();
        const busy = wanted.some((item) => ['waiting', 'loading'].includes(this.#job(item.id)?.state));
        const here = WORKING.includes(this.studio.values.tab);
        // The files are in place but the page still lists the old ones
        if (this.#arrived) {
            $('missing').hidden = !here;
            $('missingText').textContent = t('components.arrived');
            $('missingGet').textContent = t('components.reload');
            $('missingGet').hidden = false;
            return;
        }
        $('missingGet').textContent = t('components.getAll');
        $('missing').hidden = !wanted.length || !here;
        if (!wanted.length) return;
        const size = wanted.reduce((sum, item) => sum + item.size, 0);
        $('missingText').textContent = busy
            ? t('components.noticeBusy')
            : t('components.notice', { names: wanted.map((item) => t(`component.${item.role}`)).join(', '), size: sizeText(size) });
        $('missingGet').hidden = busy;
    }

    async #getRequired() {
        for (const item of this.#missing().filter((each) => !this.#job(each.id)?.state?.match(/waiting|loading/))) {
            await this.start(item.id);
        }
    }
}
