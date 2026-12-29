// The studio: what the pages share and how they are put together.

import { mountGallery, mountQueue } from './blocks/panels.js';
import { PictureViewer } from './blocks/picture-viewer.js';
import { RunReports } from './blocks/reports.js';
import { initStage } from './blocks/stage.js';
import { LivePreview } from './blocks/live-preview.js';
import { Components } from './blocks/components.js';
import { mountLanguage } from './blocks/language.js';
import { mountResizing } from './blocks/resize.js';
import { mountSections, showTab } from './blocks/tabs.js';
import { initTags } from './blocks/tags.js';
import { OwnTags } from './blocks/own-tags.js';
import { mountWeights } from './blocks/weights.js';
import { ComfyApi } from './comfy/api.js';
import { discover } from './comfy/capabilities.js';
import { fetchTags } from './comfy/library.js';
import { Runs } from './comfy/runs.js';
import { $ } from './core/dom.js';
import { SettingsForm } from './core/form.js';
import { newId } from './core/id.js';
import { allowNotices } from './core/notify.js';
import { Settings } from './core/settings.js';
import { snapshotOf } from './data/snapshot.js';
import { expandSettings, missingLists } from './data/templates.js';
import { LoraCatalog } from './lora/catalog.js';
import { cleanOff, pageIfOff, silence } from './data/features.js';
import { CanvasPage } from './pages/canvas.js';
import { CharacterCards } from './blocks/character-cards.js';
import { CaptionPage } from './pages/caption.js';
import { EnhancePage } from './pages/enhance.js';
import { CharactersPage } from './pages/characters.js';
import { DetailPage } from './pages/detail.js';
import { FilePage } from './pages/file.js';
import { GeneratePage } from './pages/generate.js';
import { InpaintPage } from './pages/inpaint.js';
import { LibraryPage } from './pages/library.js';
import { ListsPage } from './pages/lists.js';
import { LoraPage } from './pages/lora.js';
import { ScenePage } from './pages/scene.js';
import { SettingsPage } from './pages/settings.js';
import { UpscalePage } from './pages/upscale.js';
import { I2iPage } from './pages/i2i.js';
import { t } from './i18n/index.js';

// What the templates have dealt, kept over a reload
const DECKS = 'anima_studio_decks';
// The next line of each list that is taken in order
const ORDER = 'anima_studio_order';

const SESSION_KEY = 'anima_studio';

// Kept over a reload, so that progress of the running generation keeps arriving
function tabId() {
    const id = sessionStorage.getItem(SESSION_KEY) ?? newId();
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
}

export class Studio {
    constructor() {
        this.settings = new Settings();
        // The settings themselves, by name
        this.values = this.settings.values;
        this.form = new SettingsForm($('form'), this.settings);
        this.fields = this.form.fields;
        this.api = new ComfyApi(tabId());
        this.lora = new LoraCatalog();
        this.lora.onCard = (name) => this.page('library').windowCard(name);
        this.reports = new RunReports(this);
        this.runs = new Runs(this.api, this.reports);
        this.runs.listed = () => this.capabilities;
        this.stage = initStage(() => this.#showWork());
        this.preview = new LivePreview((id) => this.reports.skip(id));
        this.capabilities = {};
        this.queue = null;
        this.components = new Components(this);
        this.preferences = new SettingsPage(this);
        this.gallery = null;
        this.viewer = null;
        this.characterCards = new CharacterCards(this);
        this.pages = [
            new GeneratePage(this), new ScenePage(this), new CanvasPage(this), new I2iPage(this), new UpscalePage(this), new DetailPage(this), new InpaintPage(this),
            new CaptionPage(this), new EnhancePage(this), new FilePage(this), new ListsPage(this), new CharactersPage(this), new LibraryPage(this),
            new LoraPage(this),
        ];
    }

    page(id) {
        return this.pages.find((page) => page.id === id);
    }

    get current() {
        return this.page(this.values.tab) ?? this.page('generate');
    }

    // The lists of the templates
    get lists() {
        return this.page('lists').lists;
    }

    // How many runs wait is told by the queue below
    status(text) {
        $('status').textContent = text;
    }

    // Reads the form into the settings, keeps them and lets the pages follow
    save() {
        this.form.read();
        this.settings.store();
        for (const page of this.pages) page.refresh();
    }

    randomSeed() {
        return Math.floor(Math.random() * 2 ** 50);
    }

    setSeed(seed, field = 'seed') {
        this.fields[field].value = seed;
        this.save();
    }

    // The seed of the next run: a new one shown in its field, or `fixed`
    nextSeed(fixed, field) {
        if (!this.fields.randomSeed.checked) return fixed;
        const seed = this.randomSeed();
        this.setSeed(seed, field);
        return seed;
    }

    // The settings of one run with its templates filled in. A fixed seed always picks the
    // same; with a random one the picks are dealt like cards, so that none comes in a streak.
    // Lists taken in order move on only for the fields of `moves`
    fill(seed, moves = [], values = this.values) {
        const decks = this.fields.randomSeed.checked ? JSON.parse(localStorage.getItem(DECKS)) ?? {} : undefined;
        const order = { at: this.orderAt(), moves };
        const filled = expandSettings(values, this.lists, seed, decks, order);
        if (decks) localStorage.setItem(DECKS, JSON.stringify(decks));
        if (moves.length) localStorage.setItem(ORDER, JSON.stringify(order.at));
        return filled;
    }

    orderAt() {
        return JSON.parse(localStorage.getItem(ORDER)) ?? {};
    }

    setOrderAt(list, position) {
        localStorage.setItem(ORDER, JSON.stringify({ ...this.orderAt(), [list]: position }));
    }

    // The LoRAs of a run, each with the file ComfyUI loads for its name
    activeLoras() {
        if (!this.lora.available || !this.values.lorasOn) return [];
        return this.values.loras.map((lora) => ({ ...lora, file: this.lora.fileOf(lora.name) }));
    }

    // What a pipeline is made of: the settings `from`, those of the run and `own` ones
    runValues(from, own) {
        return { ...from, ...this.settings.preset(), loras: this.activeLoras(), finder: this.capabilities.finder, ...own };
    }

    // A template naming a list that is not there would go to the model as written
    templateProblem(...texts) {
        const missing = missingLists(texts.filter(Boolean), this.lists);
        return missing.length ? t('lists.missing', { names: missing.map((name) => `{${name}}`).join(', ') }) : null;
    }

    // What a picture of this run was made with; `from` as in snapshotOf
    snapshot(seed, from) {
        return snapshotOf(this.values, this.settings.preset(), seed, from);
    }

    // The picture on screen, null if there is none
    currentResult() {
        return $('result').hidden ? null : $('result').src;
    }

    showTab(id) {
        // A tab kept from an earlier visit may be gone: settings were one once
        showTab(this, this.page(id) ? pageIfOff(this.values, id) : 'generate');
        // The sheet of the canvas is what its tools are for
        this.pane(this.values.tab === 'canvas' ? 'result' : 'settings');
    }

    // What the user has switched off disappears, and does not work whatever was left on
    applyFeatures() {
        const { values } = this;
        values.off = cleanOff(values.off);
        silence(values);
        document.body.dataset.off = values.off.join(' ');
        for (const section of $('tabs').querySelectorAll('section')) {
            section.hidden = [...section.querySelectorAll('[data-tab]')].every((button) => values.off.includes(button.dataset.tab));
        }
        this.form.write();
        this.settings.store();
        if (pageIfOff(values, values.tab) !== values.tab) this.showTab('generate');
    }

    // Moves to a tab with a picture of the gallery
    async take(id, entry) {
        this.showTab(id);
        await this.page(id).take(entry);
    }

    // Puts prompts made elsewhere into the generation and shows them
    setPrompts({ prompt, negative }) {
        if (prompt !== undefined) this.fields.prompt.value = prompt;
        if (negative !== undefined) this.fields.negative.value = negative;
        this.page('generate').markWords();
        this.save();
        this.showTab('generate');
    }

    async #submit(event) {
        event.preventDefault();
        const wrong = this.form.wrongField();
        if (wrong) {
            wrong.reportValidity();
            return;
        }
        this.save();
        this.#showResult();
        await this.current.run();
    }

    // On a phone the page is three panes, one at a time: the settings, the result, the history
    pane(name) {
        document.body.dataset.pane = name;
        for (const button of $('phoneBar').querySelectorAll('[data-pane]')) button.setAttribute('aria-pressed', String(button.dataset.pane === name));
        scrollTo({ top: 0 });
    }

    // A run that starts takes the phone to its picture
    #showResult() {
        if (globalThis.matchMedia?.('(max-width: 700px)').matches) this.pane('result');
    }

    // The picture to paint on or to look at is in the result pane
    #showWork() {
        if (globalThis.matchMedia?.('(max-width: 700px)').matches) this.pane('result');
    }

    #panes() {
        for (const button of $('phoneBar').querySelectorAll('[data-pane]')) button.addEventListener('click', () => this.pane(button.dataset.pane));
        // The queue is the fourth of them: the button of the page stays out of sight on a phone
        const queue = $('queueToggle');
        const follow = () => { $('phoneQueue').textContent = queue.textContent; };
        new MutationObserver(follow).observe(queue, { childList: true, characterData: true, subtree: true });
        $('phoneQueue').addEventListener('click', () => queue.click());
        follow();
        this.pane('settings');
    }

    #listen() {
        this.form.element.addEventListener('input', (event) => {
            // The picker's inputs have no name and save themselves; Turbo saves after its preset is in
            if (event.target.name && event.target !== this.fields.turbo) this.save();
        });
        this.form.element.addEventListener('submit', (event) => this.#submit(event));
        this.form.element.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            this.form.element.requestSubmit();
        });
        $('interrupt').addEventListener('click', () => this.reports.stop());
        $('interruptOne').addEventListener('click', async () => {
            const id = await this.runs.drawn();
            if (id) await this.reports.skip(id);
        });
        this.#panes();
        // It stands in the queue, outside the form that saves the rest
        this.fields.notify.addEventListener('change', () => {
            if (this.fields.notify.checked) allowNotices();
            this.save();
        });
        // After a reload the sound waits for any click on the page
        document.addEventListener('pointerdown', () => this.values.notify && allowNotices(), { once: true });
        mountSections(this);
        mountWeights(document);
        mountResizing(this);
        mountLanguage(this);
    }

    async start() {
        this.form.restoreBlocks();
        this.capabilities = await discover(this.api);
        for (const page of this.pages) page.setup(this.capabilities);
        this.preferences.setup(this.capabilities);
        this.applyFeatures();
        this.save();
        this.viewer = new PictureViewer(this);
        for (const page of this.pages) page.mount();
        this.preferences.mount();
        mountQueue(this);
        this.showTab(this.values.tab);
        mountGallery(this);
        this.#listen();
        this.components.mount();
        // Without a tagger there are only the tags of the user's own and the names of the lists
        const tags = new OwnTags();
        tags.mount();
        initTags(this.form.element, () => tags.all, this.page('lists').names);
        fetchTags().then((known) => {
            tags.common = known;
        });
        // After the lists of models and LoRAs, which a preset chooses from
        this.page('generate').mountPresets();
        this.runs.follow();
        await this.lora.connect();
        await this.page('generate').startLoras();
    }
}
