// The scene tab: mannequins placed in space, each with its own text, and the picture made
// after them.

import { mapBlob, maskBlob, SceneEditor } from '../blocks/scene-editor.js';
import { upload } from '../comfy/api.js';
import { $, element } from '../core/dom.js';
import { CAMERA, cleanItems, COLOURS, commonText, deeper, FRAME, frameAround, frameOn, sides, framing, freeSpot, inFrame, mannequin, MAX_ITEMS, mirror, setShoulders, shoulders, thing, told, viewOf, VIEWS, warnings } from '../data/scene.js';
import { resolution } from '../pipelines/size.js';
import { closeness, ScenePipeline } from '../pipelines/scene.js';
import { Page } from './page.js';
import { runOf } from './run.js';
import { t } from '../i18n/index.js';

// The picture has the shape of the frame
export function sceneSize(values) {
    const { frameW, frameH } = { ...FRAME, ...values.sceneCamera };
    return resolution(`${frameW}:${frameH}`, values.megapixels);
}

const SLIDERS = { sceneTurn: 'turn', sceneLean: 'lean', sceneTilt: 'side', sceneScale: 'scale' };

export class ScenePage extends Page {
    label = t('scene.run');
    counted = true;
    #editor = null;
    #weights = '';
    #own = false;
    #ready = false;

    constructor(studio) {
        super(studio, 'scene', 'tabScene');
    }

    get items() {
        return this.values.sceneItems;
    }

    setup({ hasRegionsNode, hasStudioLllite, hasLllite, regionalWeights, regionalOnDisk, regionalElsewhere }) {
        const applies = hasStudioLllite || hasLllite;
        this.#own = hasStudioLllite;
        this.#weights = regionalWeights;
        this.#ready = Boolean(hasRegionsNode && applies && regionalWeights);
        const missing = [!hasRegionsNode && t('scene.needsRestart'), !applies && t('scene.needsLllite'), !regionalOnDisk && t(regionalElsewhere ? 'scene.weightsElsewhere' : 'scene.needsWeights')].filter(Boolean);
        $('sceneMissing').textContent = missing.join(' ');
        $('sceneMissing').hidden = !missing.length;
    }

    mount() {
        const { values, studio } = this;
        values.sceneItems = cleanItems(values.sceneItems);
        this.#editor = new SceneEditor({
            items: () => this.items,
            camera: () => values.sceneCamera,
            size: () => sceneSize(values),
            label: (item, index) => `${index + 1}. ${item.text.split(',')[0] || t(`scene.kind.${item.kind}`)}`,
            changed: () => {
                studio.settings.store();
                this.#showScene();
            },
            picked: () => this.#showScene(),
            hold: () => studio.stage.hold(),
        });
        this.#editor.mount();
        // Shown or resized: what is taken hold of is sized to the screen anew
        if (globalThis.ResizeObserver) new ResizeObserver(() => this.refresh()).observe($('sceneStage'));
        for (const button of document.querySelectorAll('[data-scene-pose]')) {
            button.addEventListener('click', () => {
                // Within the frame, wherever it is and however narrow
                const { frameX, frameW } = { ...FRAME, ...values.sceneCamera };
                this.#put(mannequin(button.dataset.scenePose, frameX / 0.78 + freeSpot(this.items, [frameW, 1])));
            });
        }
        for (const button of document.querySelectorAll('[data-scene-thing]')) {
            button.addEventListener('click', () => this.#put(thing(button.dataset.sceneThing)));
        }
        for (const button of document.querySelectorAll('[data-scene-view]')) {
            button.addEventListener('click', () => this.#editor.lookFrom(VIEWS[button.dataset.sceneView]));
        }
        for (const button of document.querySelectorAll('[data-scene-frame]')) {
            button.addEventListener('click', () => this.#frame(button.dataset.sceneFrame));
        }
        const guides = ['sceneStrength', 'sceneEnd'];
        const showGuides = () => {
            for (const id of guides) {
                $(id).value = values[id];
                $(`${id}Value`).textContent = Number(values[id]).toFixed(2);
            }
            $('sceneGuideNote').textContent = t(`scene.guide.${closeness(values.sceneStrength, values.sceneEnd)}`);
        };
        for (const id of guides) {
            $(id).addEventListener('input', () => {
                values[id] = Number($(id).value);
                studio.settings.store();
                showGuides();
            });
        }
        showGuides();
        $('sceneRatio').addEventListener('change', () => {
            if ($('sceneRatio').value) this.#reshape($('sceneRatio').value);
        });
        $('sceneCentre').addEventListener('click', () => this.#editor.centreScreen());
        $('sceneMapShow').addEventListener('click', () => {
            this.#editor.showMap = !this.#editor.showMap;
            $('sceneMapShow').setAttribute('aria-pressed', this.#editor.showMap);
            this.#editor.draw();
        });
        $('sceneWide').addEventListener('click', () => {
            values.sceneWide = !values.sceneWide;
            studio.settings.store();
            this.#showWide();
        });
        this.#showWide();
        $('sceneHome').addEventListener('click', () => studio.showTab('generate'));
        // The gear of the bar is gone with the bar: the same from here
        $('sceneSettings').addEventListener('click', () => $('settingsOpen').click());
        this.#mountFields();
        studio.characterCards.listen(() => this.#showCards());
        this.#showCards();
        document.addEventListener('keydown', (event) => {
            if (values.tab !== this.id || event.key !== 'Delete' || !this.#editor.chosen) return;
            if (event.target.matches?.('input, textarea, select') || document.querySelector('dialog[open]')) return;
            this.#remove();
        });
    }

    #mountFields() {
        const change = (act) => () => {
            const item = this.#editor.chosen;
            if (!item) return;
            act(item);
            this.#changed();
        };
        $('sceneText').addEventListener('input', change((item) => { item.text = $('sceneText').value; }));
        $('sceneAction').addEventListener('input', change((item) => Object.assign(item, { action: $('sceneAction').value, bent: false })));
        for (const [id, key] of Object.entries(SLIDERS)) $(id).addEventListener('input', change((item) => { item[key] = Number($(id).value); }));
        $('sceneShoulders').addEventListener('input', change((item) => setShoulders(item, Number($('sceneShoulders').value))));
        $('sceneCard').addEventListener('change', change((item) => {
            if (!$('sceneCard').value) return;
            item.text = this.studio.page('generate').characters.use($('sceneCard').value);
            $('sceneText').value = item.text;
            $('sceneCard').value = '';
        }));
        $('sceneNearer').addEventListener('click', change((item) => deeper(item, 0.2, this.#editor.view)));
        $('sceneFarther').addEventListener('click', change((item) => deeper(item, -0.2, this.#editor.view)));
        $('sceneFlip').addEventListener('click', change(mirror));
        $('sceneCopy').addEventListener('click', change((item) => this.#put({ ...structuredClone(item), pos: [item.pos[0] + 0.4, item.pos[1], item.pos[2]] })));
        $('sceneDelete').addEventListener('click', () => this.#remove());
        $('sceneKeep').addEventListener('click', change((item) => {
            const title = $('scenePoseName').value.trim();
            if (!title) {
                $('scenePoseName').focus();
                return;
            }
            const kept = { ...structuredClone(item), text: '', bent: false };
            this.values.scenePoses = [...this.values.scenePoses.filter((pose) => pose.title !== title), { title, item: kept }];
            $('scenePoseName').value = '';
        }));
        // Enter would start a generation: these fields stand in the same form
        for (const id of ['sceneAction', 'scenePoseName']) $(id).addEventListener('keydown', (event) => event.key === 'Enter' && event.preventDefault());
    }

    // All that stands there, or a shot of the chosen figure, of the first one if none is chosen
    #frame(part) {
        const chosen = this.#editor.chosen;
        const item = chosen?.kind === 'figure' ? chosen : this.items.find((each) => each.kind === 'figure');
        if (part !== 'full' && !item) {
            this.studio.status(t('scene.empty'));
            return;
        }
        const camera = this.values.sceneCamera;
        Object.assign(camera, part === 'full' ? frameAround(this.items, camera) : frameOn(item, camera, part));
        this.#changed();
    }

    // The frame takes the proportions asked for and keeps its middle and its area
    #reshape(ratio) {
        const camera = this.values.sceneCamera;
        const { frameW, frameH } = { ...FRAME, ...camera };
        const [w, h] = ratio.split(':').map(Number);
        const tall = Math.sqrt(frameW * frameH * h / w);
        Object.assign(camera, sides(tall * w / h, tall));
        this.#changed();
    }

    // The bar of pages and the history give their room to the scene
    #showWide() {
        document.body.classList.toggle('scene-wide', this.values.sceneWide);
        $('sceneWide').setAttribute('aria-pressed', this.values.sceneWide);
        // Says what a press will do now
        $('sceneWide').textContent = t(this.values.sceneWide ? 'scene.narrow' : 'scene.wide');
    }

    #put(item) {
        if (this.items.length >= MAX_ITEMS) {
            this.studio.status(t('scene.full', { count: MAX_ITEMS }));
            return;
        }
        this.values.sceneItems = [...this.items, item];
        this.#editor.pick(item);
        this.#changed();
    }

    #remove() {
        this.values.sceneItems = this.items.filter((item) => item !== this.#editor.chosen);
        this.#editor.pick(null);
        this.#changed();
    }

    #changed() {
        this.studio.settings.store();
        this.#editor.draw();
        this.#showScene();
    }

    #showCards() {
        const names = this.studio.characterCards.names;
        $('sceneCard').replaceChildren(new Option(t('characters.choose'), ''), ...names.map((name) => new Option(name, name)));
        $('sceneCardRow').hidden = !names.length;
    }

    // The list, the fields of the chosen one and what is to be said before drawing
    #showScene() {
        const { values, items } = this;
        const chosen = items.includes(this.#editor.chosen) ? this.#editor.chosen : null;
        const size = sceneSize(values);
        const view = viewOf(values.sceneCamera, size);
        // The proportions by name, if the frame has ones that have a name
        const named = [...$('sceneRatio').options].map((option) => option.value).find((ratio) => {
            const [w, h] = ratio.split(':').map(Number);
            return ratio && Math.abs(size[0] / size[1] * h / w - 1) < 0.015;
        });
        $('sceneRatio').value = named ?? '';
        $('sceneSize').textContent = size.join(' × ');
        $('sceneList').replaceChildren(...items.map((item, index) => {
            const dot = element('i');
            dot.style.background = COLOURS[index % COLOURS.length];
            const button = element('button', { type: 'button', ariaPressed: String(item === chosen) });
            button.append(dot, element('span', { textContent: `${index + 1}. ${item.text || t(`scene.kind.${item.kind}`)}` }));
            button.addEventListener('click', () => this.#editor.pick(item));
            return button;
        }));
        $('sceneEmpty').hidden = Boolean(items.length);
        $('sceneProps').hidden = !chosen;
        if (chosen) {
            for (const [id, value] of [['sceneText', chosen.text], ['sceneAction', chosen.action]]) {
                if (document.activeElement !== $(id)) $(id).value = value ?? '';
            }
            for (const [id, key] of Object.entries(SLIDERS)) $(id).value = chosen[key];
            $('sceneActionRow').hidden = $('scenePoseRow').hidden = $('sceneShouldersRow').hidden = chosen.kind !== 'figure';
            if (chosen.kind === 'figure') $('sceneShoulders').value = shoulders(chosen);
            $('sceneBent').hidden = !chosen.bent;
            $('sceneTold').textContent = t('scene.told', { text: told(chosen, view) });
        }
        $('sceneWarn').replaceChildren(...warnings(items, view).map(({ kind, a, b }) => element('p', {
            className: kind === 'touch' || kind === 'out' ? 'scene-note' : 'scene-note bad', textContent: t(`scene.warn.${kind}`, { a, b }),
        })));
        $('scenePoses').replaceChildren(...values.scenePoses.map(({ title, item }) => {
            const put = element('button', { type: 'button', textContent: title });
            put.addEventListener('click', () => {
                const [made] = cleanItems([{ ...structuredClone(item), pos: [0, item.pos[1], 0] }]);
                if (made) this.#put(made);
            });
            const drop = element('button', { type: 'button', textContent: '✕', title: t('common.remove') });
            drop.addEventListener('click', () => {
                values.scenePoses = values.scenePoses.filter((pose) => pose.title !== title);
                this.#changed();
            });
            const pair = element('span', { className: 'scene-saved' });
            pair.append(put, drop);
            return pair;
        }));
    }

    refresh() {
        if (!this.#editor || this.values.tab !== this.id) return;
        this.#editor.draw();
        this.#showScene();
    }

    tabChanged() {
        const here = this.values.tab === this.id;
        $('viewWork').textContent = here ? t('nav.scene') : t('stage.source');
        this.refresh();
    }

    // Why the scene cannot be drawn, null if it can
    problem() {
        if (!this.#ready) return $('sceneMissing').textContent || t('scene.needsWeights');
        if (!this.items.length) return t('scene.empty');
        const texts = this.items.flatMap((item) => [item.text, item.action]);
        return this.studio.templateProblem(this.values.negative, this.values.sceneCommon, ...texts);
    }

    // What one run of the scene is made of; `files` are the uploaded map and masks
    params(view, files, seed, filled, items = this.items) {
        const { values, studio } = this;
        const common = commonText(filled.sceneCommon ?? values.sceneCommon, items, framing(items, view));
        return {
            run: runOf(studio.runValues(filled, { seed }), common),
            size: [view.width, view.height],
            map: files.map,
            regions: items.map((item, index) => ({ mask: files.masks[index], text: told(item, view) })),
            weights: this.#weights,
            own: this.#own,
            strength: values.sceneStrength,
            end: values.sceneEnd,
            closeContact: warnings(items, view).some((each) => each.kind === 'touch' || each.kind === 'overlap'),
        };
    }

    async run() {
        const { studio, values } = this;
        const problem = this.problem();
        if (problem) {
            studio.status(problem);
            return;
        }
        const view = viewOf(structuredClone(values.sceneCamera ?? CAMERA), sceneSize(values));
        // What the frame leaves out is not drawn and not spoken of
        const items = structuredClone(this.items).filter((item) => inFrame(item, view));
        if (!items.length) {
            studio.status(t('scene.outOfFrame'));
            return;
        }
        const files = { masks: [] };
        try {
            files.map = (await upload(await mapBlob(items, view), 'scene-map.png')).file;
            for (let index = 0; index < items.length; index++) {
                files.masks.push((await upload(await maskBlob(items, view, index), `scene-mask-${index + 1}.png`)).file);
            }
        } catch (error) {
            studio.status(t('scene.uploadFailed', { error: error.message }));
            return;
        }
        const base = values.seed;
        const runs = studio.form.runCount();
        const calledOff = studio.runs.series();
        for (let run = 0; run < runs; run++) {
            const seed = studio.nextSeed(base + run);
            // Only what is drawn takes from the lists
            const filled = studio.fill(seed, ['negative', 'sceneCommon', 'sceneItems'], { ...values, sceneItems: items });
            const params = this.params(view, files, seed, filled, filled.sceneItems);
            const snapshot = { ...studio.snapshot(seed, filled), prompt: [params.run.prompt, ...params.regions.map((each) => each.text)].join('. ') };
            delete snapshot.template;
            if (!await studio.runs.sendUnless(calledOff, new ScenePipeline(params), snapshot)) return;
            studio.status(t('queue.queued'));
        }
    }
}

