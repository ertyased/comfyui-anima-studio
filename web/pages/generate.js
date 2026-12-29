// The generation tab: the prompt, the model and the blocks around a new picture.

import { CharactersBlock } from '../blocks/characters.js';
import { ControlNetBlock, controlOf } from '../blocks/control-net.js';
import { LayoutBlock } from '../blocks/layout.js';
import { cleanBlocks, regionsOf } from '../data/layout.js';
import { EndlessLoop } from '../blocks/endless.js';
import { pastedPicture } from '../blocks/image-input.js';
import { initPresets } from '../blocks/presets.js';
import { ReferenceBlock, referenceOf } from '../blocks/reference.js';
import { VariantsGrid } from '../blocks/variants-grid.js';
import { $, element, fill } from '../core/dom.js';
import { DEFAULTS, knownSettings } from '../core/settings.js';
import { withLoras } from '../data/characters.js';
import { toggleWord } from '../data/prompt.js';
import { LoraPicker } from '../lora/picker.js';
import { turboFiles, TurboPicker } from '../lora/turbo.js';
import { expandSettings, linesOf, listKey, orderedIn } from '../data/templates.js';
import { GenerationPipeline } from '../pipelines/generation.js';
import { CUSTOM_RATIO, followsControl, imageSize, RATIOS, upscaledSize } from '../pipelines/size.js';
import { detailerOf, detailTargets, styled } from './detail.js';
import { Page } from './page.js';
import { runOf } from './run.js';
import { upscalerOf } from './upscale.js';
import { t } from '../i18n/index.js';

export function generationParams(values) {
    const size = imageSize(values);
    const [width, height] = size;
    const regions = regionsOf(values);
    return {
        run: {
            ...runOf(values),
            ...(values.variationStrength > 0 && { variation: { seed: values.variationSeed, strength: values.variationStrength } }),
        },
        regions,
        softBorders: values.regionsSoft,
        closeContact: values.regionsClose,
        size,
        control: controlOf(values),
        reference: referenceOf(values),
        detail: values.autoDetail && values.finder ? {
            ...detailerOf(values),
            // The text of the places, where they have one apart from the picture's
            text: values.detailStyle?.trim() ? styled(values, values.prompt) : '',
        } : null,
        upscale: values.autoUpscale ? upscalerOf(values, upscaledSize({ width, height }, values.upscaleFactor)) : null,
    };
}

export class GeneratePage extends Page {
    label = t('gen.run');
    counted = true;
    #loraPicker = null;
    #turboPicker = null;
    // The LoRA files of ComfyUI, which a Turbo LoRA must be one of
    #loraFiles = [];
    #models = [];

    constructor(studio) {
        super(studio, 'generate', 'tabGenerate');
        this.characters = new CharactersBlock(studio, this);
        this.layout = new LayoutBlock(studio, this.characters);
        this.control = new ControlNetBlock(studio);
        this.reference = new ReferenceBlock(studio);
        this.grid = new VariantsGrid(studio, this);
        this.endless = new EndlessLoop(studio, this);
    }

    setup(capabilities) {
        const { models, loraFiles, samplers, schedulers } = capabilities;
        const { fields, values } = this.studio;
        this.layout.setup(capabilities);
        this.control.setup(capabilities);
        this.reference.setup(capabilities);
        if (!loraFiles.includes(values.turboLora)) values.turboLora = turboFiles(loraFiles)[0] ?? '';
        this.#loraFiles = loraFiles;
        this.#models = models;
        this.showModels();
        fill(fields.sampler, samplers, values.sampler);
        fill(fields.scheduler, schedulers, values.scheduler);
        fill(fields.ratio, RATIOS, values.ratio);
        fields.ratio.add(new Option(t('ratio.custom'), CUSTOM_RATIO));
    }

    mount() {
        const { studio } = this;
        const { fields } = studio;
        this.layout.mount();
        this.characters.onList = () => this.layout.show();
        this.characters.mount();
        this.control.mount();
        this.reference.mount();
        document.addEventListener('paste', (event) => this.#paste(event));
        this.grid.mount();
        $('autoDetailSettings').addEventListener('click', () => studio.showTab('detail'));
        $('autoUpscaleSettings').addEventListener('click', () => studio.showTab('upscale'));
        // The preset must be swapped in before the step fields are read
        fields.turbo.addEventListener('change', () => {
            this.values.turbo = fields.turbo.checked;
            studio.form.showPreset();
            studio.save();
        });
        $('loraCheckStart').addEventListener('click', () => {
            studio.save();
            studio.showTab('lora');
        });
    }

    // A copied picture goes to the field under the pointer, else to the first of an open block
    #paste(event) {
        const file = this.values.tab === this.id && pastedPicture(event);
        // Text copied along with a picture is meant for the text field it is pasted into
        if (!file || (event.target?.matches?.('input, textarea') && event.clipboardData.getData('text/plain'))) return;
        if (document.querySelector('dialog[open]')) return;
        const open = [this.control.input, ...this.reference.inputs].filter((input) => {
            const block = $(`${input.prefix}Drop`).closest('details');
            return block.open && block.offsetParent;
        });
        const hovered = open.find((input) => ['Drop', 'Preview'].some((part) => $(input.prefix + part).matches(':hover')));
        event.preventDefault();
        if (!open.length) return this.studio.status(t('image.pasteNowhere'));
        (hovered ?? open[0]).use(file, 'pasted.png');
    }

    // After the lists of models and LoRAs, which a preset chooses from
    mountPresets() {
        const { studio } = this;
        initPresets({
            select: $('presetSelect'),
            save: $('presetSave'),
            remove: $('presetRemove'),
            row: $('presetRow'),
            naming: $('presetNaming'),
            nameField: $('presetName'),
            confirmName: $('presetConfirm'),
            cancelName: $('presetCancel'),
            current: () => ({ ...this.values, ...studio.settings.preset(), turboStrength: studio.settings.turboPreset().turboStrength }),
            apply: (values) => {
                this.apply(values);
                studio.status(t('preset.applied'));
            },
            onError: (text) => studio.status(text),
        });
    }

    // The pickers of LoRAs, once it is known whether Lora Manager answers
    // The list is read anew, and what the studio has chosen takes what changed
    async reloadLoras() {
        const { studio, values } = this;
        await studio.lora.refresh();
        for (const kept of values.loras) {
            const entry = studio.lora.entryOf(kept.name);
            if (entry) Object.assign(kept, { words: entry.words, preview: entry.preview, nsfwLevel: entry.nsfwLevel });
        }
        studio.settings.store();
        this.lorasChanged();
    }

    async startLoras() {
        const { studio, values } = this;
        const { fields, lora } = studio;
        this.#turboPicker = new TurboPicker($('turboBlock'), lora, {
            files: this.#loraFiles,
            selected: values.turboLora,
            onSelect: (file) => {
                values.turboLora = file;
                studio.form.showPreset();
                studio.save();
            },
        });
        await this.#turboPicker.render();
        if (!lora.available) {
            fields.lorasOn.disabled = true;
            $('loraStatus').textContent = t('gen.noLoras');
            return;
        }
        $('loraCheck').hidden = false;
        // A picture could leave half of an entry behind, which the picker cannot draw
        values.loras.splice(0, values.loras.length, ...values.loras.map((kept) => lora.complete(kept)));
        // Entries kept from before get the preview the file has now
        for (const kept of values.loras) Object.assign(kept, lora.previewOf(kept.name));
        document.body.classList.toggle('blur-adult', values.blurPreviews);
        this.#loraPicker = new LoraPicker($('loras'), lora, {
            loras: values.loras,
            blur: values.blurPreviews,
            filter: values.pickerFilter,
            onFilter: () => studio.settings.store(),
            onBlur: (on) => this.setBlur(on),
            onWord: (word) => {
                fields.prompt.value = toggleWord(fields.prompt.value, word);
                studio.save();
            },
            getPrompt: () => fields.prompt.value,
            onChange: () => {
                studio.settings.store();
                this.#showLoraCount();
            },
        });
        fields.prompt.addEventListener('input', this.#loraPicker.markWords);
        fields.variationStrength.addEventListener('input', () => this.showVariation());
        this.showVariation();
        $('loraStatus').remove();
        // After the LoRAs themselves, which are what the block is opened for
        $('loras').append($('loraCheck'));
        this.#showLoraCount();
    }

    // The models to choose from: those named for Anima, or all of them if the user wants
    showModels() {
        const { fields, values } = this.studio;
        const named = this.#models.filter((name) => /anima/i.test(name));
        fill(fields.model, values.allModels || !named.length ? this.#models : named, values.model);
    }

    setBlur(on) {
        this.values.blurPreviews = on;
        document.body.classList.toggle('blur-adult', on);
        this.studio.settings.store();
        if (this.#loraPicker) this.#loraPicker.blur.checked = on;
        this.studio.fields.blurPreviews.checked = on;
    }

    // The LoRAs of the generation were changed from another page
    lorasChanged() {
        this.#loraPicker?.render();
        this.#showLoraCount();
    }

    // Adds a LoRA to the generation or takes it out
    toggleLora(name, done) {
        const { studio, values } = this;
        const at = values.loras.findIndex((lora) => lora.name === name);
        if (at >= 0) {
            values.loras.splice(at, 1);
        } else {
            const { title, folder, ...entry } = studio.lora.entryOf(name);
            values.loras.push(entry);
            values.lorasOn = true;
            studio.fields.lorasOn.checked = true;
        }
        studio.settings.store();
        this.lorasChanged();
        done();
    }

    // Puts the LoRAs of a character card among those of the generation
    addLoras(added) {
        const { studio, values } = this;
        const entries = added.map((lora) => studio.lora.complete({ ...lora, active: true }));
        values.loras.splice(0, values.loras.length, ...withLoras(values.loras, entries));
        values.lorasOn = true;
        studio.fields.lorasOn.checked = true;
        studio.settings.store();
        this.lorasChanged();
    }

    // So that a collapsed block still tells how many LoRAs are applied
    #showLoraCount() {
        const count = this.values.loras.filter((lora) => lora.active).length;
        $('loraCount').textContent = count ? t('gen.enabledCount', { count }) : '';
        this.grid.fillParams();
    }

    markWords() {
        this.#loraPicker?.markWords();
    }

    // Takes a LoRA seen in the lab into the studio, with the weight it was seen at
    useLora(lora, weight) {
        const { loras } = this.values;
        const entry = { ...structuredClone(lora), strength: weight, clipStrength: weight, active: true };
        const at = loras.findIndex((each) => each.name === lora.name);
        if (at >= 0) loras[at] = entry;
        else loras.push(entry);
        this.values.lorasOn = true;
        this.studio.fields.lorasOn.checked = true;
        this.studio.settings.store();
        this.#loraPicker?.render();
        this.#showLoraCount();
    }

    refresh() {
        const { values } = this;
        const { fields } = this.studio;
        this.grid.fillParams();
        this.layout.refresh();
        this.control.refresh();
        this.reference.refresh();
        const matching = followsControl(values);
        fields.ratio.disabled = matching;
        const custom = values.ratio === CUSTOM_RATIO && !matching;
        $('customSize').hidden = !custom;
        $('megapixelsField').hidden = custom;
        this.#showNotes();
        this.showOrder();
        const [width, height] = imageSize(values);
        $('size').textContent = `${width} × ${height}`;
        $('autoUpscaleSize').textContent = `${width} × ${height} → ${upscaledSize({ width, height }, values.upscaleFactor).join(' × ')}`;
    }

    // What the closed blocks hold
    // The fields this run draws with: only they move a list taken in order on
    #orderedFields() {
        const { values } = this;
        return ['prompt', 'negative', ...(values.regionsOn ? ['regionsPrefix', 'regions'] : []),
            ...(values.autoDetail ? ['detailStyle'] : []), ...(values.autoUpscale ? ['upscalePrompt'] : [])];
    }

    // For each list the prompts take in order: which line comes next, to be changed
    showOrder() {
        const { values, studio } = this;
        const box = $('orderedLists');
        // Not from under a number being typed
        if (box.contains?.(document.activeElement)) return;
        const names = orderedIn([values.prompt, values.negative,
            ...(values.regionsOn ? [values.regionsPrefix, ...cleanBlocks(values.regions).map((block) => block.text)] : [])]);
        const lists = names.length ? Object.entries(studio.lists) : [];
        const at = names.length ? studio.orderAt() : {};
        box.replaceChildren(...names.flatMap((key) => {
            const [name, text] = lists.find(([each]) => listKey(each) === key) ?? [];
            const count = linesOf(text ?? '').length;
            if (!count) return [];
            const next = element('input', { type: 'number', min: 1, max: count, value: ((at[key] ?? 0) % count) + 1 });
            next.addEventListener('change', () => {
                studio.setOrderAt(key, Math.min(count, Math.max(1, Math.round(next.value) || 1)) - 1);
                next.value = studio.orderAt()[key] + 1;
            });
            // Enter would start a generation: the field stands in the same form
            next.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                next.blur();
            });
            const row = element('label', { className: 'ordered' });
            row.append(element('span', { textContent: t('gen.orderNext', { name }) }), next,
                element('span', { textContent: t('gen.orderOf', { count }) }));
            return [row];
        }));
    }

    #showNotes() {
        const { values } = this;
        const { steps, cfg } = this.studio.settings.preset();
        const model = values.model.replace(/\.safetensors$/, '');
        $('generationNote').textContent = t('gen.summary', { model: model || '—', steps, cfg });
        $('controlNote').textContent = values.controlImage ? '' : t('control.noSample');
        const targets = [values.detailFace && t('detail.face'), values.detailHand && t('detail.hand'), values.detailOwn.trim()].filter(Boolean);
        $('detailNote').textContent = targets.length ? t('gen.detailSummary', { targets: targets.join(', '), strength: values.detailDenoise }) : t('detail.noTargets');
    }

    // Puts values into the settings and the page; what is not given stays as it is
    apply({ loras, steps, cfg, turboStrength, turboLora, source, grid, template, ...plain }) {
        const { studio, values } = this;
        Object.assign(values, knownSettings(plain, DEFAULTS));
        // A size the fields can hold
        for (const name of ['width', 'height']) values[name] = Math.round(values[name] / 8) * 8;
        if (loras) {
            values.loras.splice(0, values.loras.length, ...structuredClone(loras).map((lora) => studio.lora.complete(lora)));
            if (loras.length && plain.lorasOn === undefined) values.lorasOn = true;
        }
        if (turboLora !== undefined) {
            if (this.#loraFiles.includes(turboLora)) values.turboLora = turboLora;
            else if (values.turbo) values.turbo = false;
        }
        const run = Object.fromEntries(Object.entries({ steps, cfg }).filter(([, value]) => value !== undefined));
        if (values.turbo) {
            const preset = studio.settings.turboPreset();
            values.turboPresets[values.turboLora] = { ...preset, ...run, ...(turboStrength !== undefined && { turboStrength }) };
        } else {
            values.full = { ...values.full, ...run };
        }
        studio.form.write();
        studio.save();
        this.#loraPicker?.render();
        this.layout.show();
        this.control.input?.show();
        this.reference.show();
        this.#turboPicker?.select(values.turboLora);
        this.#showLoraCount();
        this.showVariation();
    }

    // Takes what a picture was made with. The seed is fixed too, so that the next run repeats it
    applySnapshot(snapshot) {
        this.apply({
            // Pictures made before these blocks have no setting for them
            // ...and older ones with ControlNet gave the model the picture as it was
            regionsOn: false, regionsPrefix: '', controlOn: false, refOn: false, autoDetail: false, autoUpscale: false, controlPrepare: 'none',
            // The prompt of a picture is kept as it was drawn: adding to it again would change it
            enhanceAuto: false,
            variationStrength: 0,
            controlCut: 0, controlBlur: 0,
            controlDepthSize: 1008, controlDepthNorm: 'min_max',
            // A reference of a picture made before there was a choice was of the adapter
            ...(snapshot.refOn && { refKind: 'adapter', refFidelity: 1, refMegapixels: 1 }),
            ...snapshot,
            ...(snapshot.seed !== undefined && { randomSeed: false }),
        });
        this.studio.status(t('gen.settingsTaken'));
    }

    // The setting that differs from one run to the next
    get varied() {
        return this.values.variationStrength > 0 ? 'variationSeed' : 'seed';
    }

    // The second seed is of no use without variations
    showVariation() {
        $('variationSeedField').hidden = !(Number(this.studio.fields.variationStrength.value) > 0);
    }

    // Why a generation cannot start, null if it can
    problem() {
        const { values } = this;
        return (values.variationStrength > 0 && !this.studio.capabilities.hasVariation && t('gen.variationRestart'))
            || (values.autoDetail && !detailTargets(values) && t('gen.autoDetailEmpty'))
            || (values.enhanceAuto && !this.studio.page('enhance').ready && t('enhance.unavailable'))
            || (values.regionsOn && this.layout.missing && t('regions.missing'))
            || (values.regionsOn && !cleanBlocks(values.regions).some((block) => block.text.trim()) && t('gen.regionsEmpty'))
            || (values.controlOn && !values.controlImage && t('gen.controlNoImage'))
            || (values.refOn && !values.refImage && t('gen.refNoImage'))
            || this.studio.templateProblem(values.prompt, values.negative,
                ...(values.regionsOn ? [values.regionsPrefix, ...cleanBlocks(values.regions).map((block) => block.text)] : []), values.autoDetail && values.detailStyle,
                values.autoUpscale && values.upscalePrompt);
    }

    // The pipeline and snapshot of one generation, null if the control image could not be
    // made or the prompt not enhanced. `variant` is the cell of a grid this run fills
    async generation(seed, variant) {
        const { studio, values } = this;
        let controlFile;
        try {
            controlFile = await this.control.file();
        } catch (error) {
            studio.status(t('control.prepareFailed', { error: error.message }));
            return null;
        }
        // The cells of a grid differ in what is varied only: they are not dealt from the deck,
        // and a list taken in order gives all of them the same line
        const filled = variant
            ? expandSettings(values, studio.lists, seed, undefined, { at: studio.orderAt() })
            : studio.fill(seed, this.#orderedFields());
        if (!variant) this.showOrder();
        // The prompt as written is kept with the picture as its template
        if (values.enhanceAuto) {
            studio.status(t('enhance.writing'));
            try {
                filled.prompt = await studio.page('enhance').enlargedPrompt(filled.prompt, seed);
            } catch (error) {
                studio.status(t('common.error', { message: error.message }));
                return null;
            }
        }
        let refFiles;
        try {
            refFiles = await this.reference.files();
        } catch (error) {
            studio.status(t('common.error', { message: error.message }));
            return null;
        }
        // With variations the seed stays, and what a run brings of its own is the second one
        const own = !variant && values.variationStrength > 0 ? { seed: values.seed, variationSeed: seed } : { seed };
        const used = studio.runValues(filled, { ...own, ...variant?.patch, controlFile, refFiles });
        const { variationStrength, variationSeed } = used;
        return {
            pipeline: new GenerationPipeline(generationParams(used)),
            snapshot: {
                ...studio.snapshot(own.seed, filled), ...(variationStrength > 0 && { variationStrength, variationSeed }),
                ...variant?.patch, ...(variant && { grid: variant.grid }),
            },
        };
    }

    async run() {
        const { studio, values } = this;
        const problem = this.problem();
        if (problem) {
            studio.status(problem);
            return;
        }
        if (values.gridOn) {
            await this.grid.queue();
            return;
        }
        const base = values[this.varied];
        const runs = studio.form.runCount();
        const calledOff = studio.runs.series();
        for (let run = 0; run < runs; run++) {
            const made = await this.generation(studio.nextSeed(base + run, this.varied));
            if (!made || !await studio.runs.sendUnless(calledOff, made.pipeline, made.snapshot)) return;
            studio.status(t('queue.queued'));
        }
    }
}
