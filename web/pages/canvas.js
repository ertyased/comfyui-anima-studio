// The canvas: one picture worked on step by step. A run brings variants that wait; the
// one kept becomes the next step, and nothing reaches the gallery until it is saved.

import { initPaint } from '../blocks/paint.js';
import { carryOver, initSpots } from '../blocks/spots.js';
import { fetchFile, imageUrl, upload, viewUrl } from '../comfy/api.js';
import { $, element } from '../core/dom.js';
import { NO_GROW, growBy, growFor, grown, outpaintFiles } from '../data/outpaint.js';
import { replacePrompt } from '../data/prompt.js';
import { DetailPipeline, FindPipeline, InpaintPipeline, SavePipeline, UpscalePipeline, WordMaskPipeline } from '../pipelines/rework.js';
import { GenerationPipeline } from '../pipelines/generation.js';
import { imageSize, upscaledSize } from '../pipelines/size.js';
import { counted, detailParams, detailTargets, findParams, styled } from './detail.js';
import { ReworkPage } from './rework-page.js';
import { runOf } from './run.js';
import { upscalerOf } from './upscale.js';
import { t } from '../i18n/index.js';

// How far back the steps are remembered
const STEPS = 30;
// A mask by words takes all that each word names, not the one best
const NAMED = 50;
// How many closed works are kept to go back to
const CLOSED = 6;
// Variants kept on the steps of a work, each with its settings: the storage of the browser is small
const KEPT = 24;
const SWATCHES = ['#ee3b3b', '#f2a23c', '#f2e14c', '#4fbf67', '#3f8fe8', '#8a5cd8', '#ffffff', '#111111'];

const capital = (word) => word[0].toUpperCase() + word.slice(1);

// The detailer of the canvas has settings of its own under other names
const asDetail = (values) => ({
    ...values,
    detailImage: values.canvasImage,
    detailFound: values.canvasFound,
    detailFace: values.canvasFace,
    detailHand: values.canvasHand,
    detailOwn: values.canvasOwn,
    detailThreshold: values.canvasThreshold,
    detailDenoise: values.canvasPlacesDenoise,
    detailPrompt: values.canvasPrompt,
    detailStepsOn: false,
});

export const canvasTargets = (values) => detailTargets(asDetail(values));

// The prompt of the canvas replaces the common one but for the quality tags
const promptOf = (values) => {
    const own = values.canvasPrompt.trim();
    return own ? replacePrompt(values.prompt, own) : values.prompt;
};

// A picture drawn from nothing: a sketch leading by its lines
function fromNothing(values, prompt, control) {
    const { width, height } = values.canvasImage;
    return { run: runOf(values, prompt), size: [width, height].map((side) => Math.round(side / 8) * 8), control };
}

export function canvasParams(values) {
    const own = values.canvasPrompt.trim();
    const image = values.canvasImage;
    if (values.canvasTool === 'sketch' && values.canvasFollow === 'lines') {
        return fromNothing(values, promptOf(values), {
            file: values.canvasSketch, model: values.canvasLineWeights,
            strength: values.canvasLineStrength, start: 0, end: 0.8,
        });
    }
    if (values.canvasTool === 'sketch' && values.canvasFollow === 'colours') {
        const upscale = {
            size: [image.width, image.height], model: '', redraw: true,
            denoise: values.canvasFollowDenoise, steps: values.steps, prompt: '',
        };
        return { run: runOf(values, promptOf(values)), image: values.canvasSketch, upscale };
    }
    if (values.canvasTool === 'places') return detailParams(asDetail(values));
    if (values.canvasTool === 'whole') {
        const enlarged = {
            ...values,
            upscaleModel: values.canvasUpscaleModel,
            upscaleRedraw: true,
            upscaleDenoise: values.canvasI2iDenoise,
            upscalePrompt: own,
            upscaleStepsOn: false,
        };
        return { run: runOf(values), image: image.file, upscale: upscalerOf(enlarged, upscaledSize(image, values.canvasI2iFactor)) };
    }
    return {
        run: runOf(values, styled(values, own ? replacePrompt(values.prompt, own) : values.prompt)),
        // A sketch is painted into the picture before it is redrawn
        image: values.canvasSketch || image.file,
        mask: values.canvasMask,
        denoise: { rect: values.canvasRectDenoise, extend: values.canvasExtendDenoise }[values.canvasTool] ?? values.canvasDenoise,
        context: values.canvasContext,
        whole: values.canvasWhole,
        size: values.canvasSize,
        weights: values.canvasGuide ? values.canvasWeights : '',
    };
}

export class CanvasPage extends ReworkPage {
    label = t('canvas.runMask');
    imageKey = 'canvasImage';
    promptKey = 'canvasPrompt';
    params = canvasParams;
    #paint = null;
    #weights = '';
    // Held down: the first picture is shown
    // The first picture lies on the board, one of another shape than the current
    #before = false;
    #spots = null;
    // While a handle is dragged, the scale the drag began with
    #held = 0;
    #lineWeights = '';

    constructor(studio) {
        super(studio, 'canvas', 'tabCanvas');
    }

    setup({ inpaintWeights, hasStudioNode, upscaleModels, finder, controlWeights = [], hasRedrawOptions }) {
        const { fields } = this.studio;
        if (!hasRedrawOptions) {
            fields.canvasWhole.disabled = fields.canvasSize.disabled = true;
            fields.canvasWhole.checked = false;
        }
        // Lines are followed by a ControlNet of the usual LLLite kind
        const lines = controlWeights.filter((name) => !/vace/i.test(name));
        this.#lineWeights = lines.includes(this.values.controlModel) ? this.values.controlModel : lines[0] ?? '';
        if (!this.#lineWeights) document.querySelector('[name=canvasFollow] [value=lines]').disabled = true;
        // Without a detector there is nothing to look for places with
        if (!finder) document.querySelector('[name=canvasTool][value=places]').disabled = true;
        // A choice and steps kept from the scene tool, which is gone
        if (this.values.canvasTool === 'cast') this.values.canvasTool = 'sketch';
        for (const step of this.values.canvasSteps) if (step.tool === 'cast') step.tool = 'whole';
        this.#weights = inpaintWeights;
        fields.canvasUpscaleModel.replaceChildren(
            new Option(t('upscale.noModel'), ''),
            ...upscaleModels.map((name) => new Option(name, name)),
        );
        if (!inpaintWeights) {
            fields.canvasGuide.disabled = true;
            fields.canvasGuide.checked = false;
        }
        // Without the node of the studio there is nothing to redraw with
        if (!hasStudioNode) {
            $('canvasStatus').textContent = t('inpaint.needsNode');
            $('canvasStatus').hidden = false;
        }
    }

    mount() {
        const { studio, values } = this;
        const { fields } = studio;
        this.#paint = initPaint({
            area: $('canvasPaint'),
            stage: $('canvasStage'),
            view: $('canvasZoom'),
            fit: $('canvasFit'),
            alpha: fields.canvasAlpha,
            softness: fields.canvasSoft,
            picture: $('canvasPicture'),
            canvas: $('canvasMarks'),
            sketch: $('canvasSketchLayer'),
            color: fields.canvasColor,
            // The sketch is a tool of its own; the picker goes to it
            sketching: {
                get checked() {
                    return values.canvasTool === 'sketch';
                },
                set checked(on) {
                    if (!on) return;
                    fields.canvasTool.value = 'sketch';
                    studio.save();
                },
            },
            picker: $('canvasPicker'),
            cursor: $('canvasCursor'),
            brush: fields.canvasBrush,
            eraser: $('canvasEraser'),
            undo: $('canvasUndo'),
            clear: $('canvasClear'),
            getImage: () => values.canvasImage,
            getUrl: viewUrl,
            getStrokes: () => values.canvasStrokes,
            isShown: () => values.tab === 'canvas' && this.#board() === 'paint',
            onChange: () => studio.settings.store(),
            mode: () => ({ rect: 'rect', whole: 'view', move: 'view' })[values.canvasTool] ?? 'paint',
        });
        super.mount();
        $('canvasOpen').addEventListener('click', () => $('canvasFile').click());
        $('canvasGallery').addEventListener('click', () => $('openLibrary').click());
        this.#spots = initSpots({
            view: $('canvasSpots'),
            picture: $('canvasSpotsPicture'),
            list: $('canvasSpotsList'),
            getFound: () => values.canvasFound,
            onChange: () => studio.settings.store(),
            onLost: () => {
                $('canvasSpots').hidden = true;
            },
        });
        this.#spots.render();
        $('canvasFind').addEventListener('click', () => this.find());
        this.#mountExtend();
        $('canvasNew').addEventListener('click', () => this.newSheet());
        $('canvasSelect').addEventListener('click', () => this.selectByWords());
        // Enter looks for the words and does not start a generation
        fields.canvasWords.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
            this.selectByWords();
        });
        $('canvasBefore').addEventListener('click', () => this.curtain());
        this.#mountSwatches();
        this.#mountCommon();
        // The board takes what room is left, and the picture is fitted into it
        new ResizeObserver(() => this.#fit()).observe($('canvasBoard'));
        $('canvasBack').addEventListener('click', () => this.goTo(values.canvasAt - 1));
        $('canvasSave').addEventListener('click', () => this.keepInGallery());
        $('canvasKeep').addEventListener('click', () => this.accept());
        // A second press while the pictures are on their way would save them twice
        const saving = [$('canvasSaveOne'), $('canvasSaveAll')];
        const save = async (variants) => {
            for (const button of saving) button.disabled = true;
            await this.saveVariants(variants);
            for (const button of saving) button.disabled = false;
        };
        saving[0].addEventListener('click', () => save([values.canvasVariants[values.canvasPicked]].filter(Boolean)));
        saving[1].addEventListener('click', () => save([...values.canvasVariants]));
        $('canvasDiscard').addEventListener('click', () => this.discard());
        $('canvasDiscardAll').addEventListener('click', () => {
            values.canvasVariants = [];
            this.#changed();
        });
        document.addEventListener('keydown', (event) => {
            const count = values.canvasVariants.length;
            const step = { ArrowLeft: -1, ArrowRight: 1 }[event.code];
            if (!step || count < 2 || values.tab !== 'canvas' || event.target.matches?.('input, textarea, select')) return;
            event.preventDefault();
            this.pick((values.canvasPicked + step + count) % count);
        });
        this.#draw();
    }

    #mountSwatches() {
        const color = this.studio.fields.canvasColor;
        $('canvasSwatches').replaceChildren(...SWATCHES.map((value) => {
            const swatch = element('button', { type: 'button', title: value });
            swatch.style.background = value;
            swatch.addEventListener('click', () => {
                color.value = value;
                color.dispatchEvent(new Event('input', { bubbles: true }));
            });
            return swatch;
        }));
    }

    // The prompt, the model and Turbo of the generation, at hand beside the picture
    #mountCommon() {
        const { fields } = this.studio;
        $('canvasMainPrompt').addEventListener('input', () => {
            fields.prompt.value = $('canvasMainPrompt').value;
            this.studio.save();
            this.studio.page('generate').markWords();
        });
        $('canvasMainModel').addEventListener('change', () => {
            fields.model.value = $('canvasMainModel').value;
            for (const type of ['input', 'change']) fields.model.dispatchEvent(new Event(type, { bubbles: true }));
        });
        // A click, so that the steps and CFG of Turbo come in as they do on its own page
        $('canvasMainTurbo').addEventListener('change', () => fields.turbo.click());
    }

    #showCommon() {
        const { fields } = this.studio;
        const select = $('canvasMainModel');
        select.replaceChildren(...[...fields.model.options].map((option) => new Option(option.textContent, option.value)));
        select.value = fields.model.value;
        if (document.activeElement !== $('canvasMainPrompt')) $('canvasMainPrompt').value = fields.prompt.value;
        $('canvasMainTurbo').checked = fields.turbo.checked;
        $('canvasMainTurbo').disabled = fields.turbo.disabled;
    }

    #mountExtend() {
        const { values, studio } = this;
        studio.fields.canvasRatio.addEventListener('change', () => {
            values.canvasRatio = studio.fields.canvasRatio.value;
            // What was said about a missing growth no longer holds
            studio.status('');
            if (values.canvasImage) values.canvasGrow = growFor(values.canvasImage, values.canvasRatio);
            this.#changed();
        });
        for (const handle of $('canvasFrame').children) {
            const { side } = handle.dataset;
            const across = side === 'left' || side === 'right';
            const from = (event) => (across ? event.clientX : event.clientY);
            const outwards = side === 'left' || side === 'top' ? -1 : 1;
            let start = null;
            handle.addEventListener('pointerdown', (event) => {
                if (!values.canvasImage) return;
                handle.setPointerCapture(event.pointerId);
                studio.status('');
                this.#held = this.#scale();
                start = { at: from(event), grow: values.canvasGrow[side] };
            });
            handle.addEventListener('pointermove', (event) => {
                if (!start) return;
                const amount = start.grow + (outwards * (from(event) - start.at)) / this.#held;
                const most = across ? values.canvasImage.width : values.canvasImage.height;
                values.canvasGrow = { ...values.canvasGrow, [side]: growBy(amount, most) };
                values.canvasRatio = studio.fields.canvasRatio.value = '';
                this.#layoutExtend();
                this.#showSize();
            });
            const finish = () => {
                if (!start) return;
                start = null;
                this.#held = 0;
                this.#changed();
            };
            handle.addEventListener('pointerup', finish);
            handle.addEventListener('pointercancel', finish);
        }
    }

    // How large the picture of the extending is drawn: what is added has room, and some more
    #scale() {
        const { canvasImage: image, canvasGrow: grow } = this.values;
        const { clientWidth, clientHeight } = $('canvasBoard');
        const across = image.width + 2 * Math.max(grow.left, grow.right, image.width * 0.2);
        const down = image.height + 2 * Math.max(grow.top, grow.bottom, image.height * 0.2);
        return Math.min(clientWidth / across, clientHeight / down);
    }

    #layoutExtend() {
        const { canvasImage: image, canvasGrow: grow } = this.values;
        if (!image || $('canvasExtend').hidden) return;
        const scale = this.#held || this.#scale();
        const { clientWidth, clientHeight } = $('canvasBoard');
        const left = (clientWidth - image.width * scale) / 2;
        const top = (clientHeight - image.height * scale) / 2;
        const inner = $('canvasInner');
        const url = viewUrl(image.file);
        if (inner.getAttribute('src') !== url) inner.src = url;
        Object.assign(inner.style, { left: `${left}px`, top: `${top}px`, width: `${image.width * scale}px`, height: `${image.height * scale}px` });
        const size = grown(image, grow);
        Object.assign($('canvasFrame').style, {
            left: `${left - grow.left * scale}px`,
            top: `${top - grow.top * scale}px`,
            width: `${size.width * scale}px`,
            height: `${size.height * scale}px`,
        });
    }

    #fit() {
        const image = this.values.canvasImage;
        const { clientWidth, clientHeight } = $('canvasBoard');
        if (!image || !clientWidth) return;
        const width = `${Math.floor(Math.min(clientWidth, (clientHeight * image.width) / image.height))}px`;
        $('canvasStage').style.width = width;
        $('canvasSpots').style.width = width;
        this.#layoutExtend();
    }

    // The picture the board is showing instead of the step: the first one while "before"
    // is held, else the variant looked at
    #shown() {
        const { canvasVariants: variants, canvasPicked: picked, canvasSteps: steps } = this.values;
        if (this.#before && steps.length) return { ...steps[0], url: viewUrl(steps[0].file) };
        return variants[picked] ?? null;
    }

    // Which of the views the board holds: the brush, the frame of the extending, the places
    // found, or another picture of a different shape laid in place of them all
    #board() {
        const { canvasImage: image, canvasTool: tool, canvasFound: found } = this.values;
        if (!image) return null;
        const shown = this.#shown();
        const reshaped = shown?.width && Math.abs((shown.width * image.height) / (shown.height * image.width) - 1) > 0.005;
        if (shown && (reshaped || tool === 'extend' || (tool === 'places' && found))) return 'wide';
        if (tool === 'extend') return 'extend';
        return tool === 'places' && found ? 'places' : 'paint';
    }

    #showBoard() {
        const board = this.#board();
        const shown = this.#shown();
        this.#paint.render();
        $('canvasExtend').hidden = board !== 'extend';
        $('canvasPlaces').hidden = board !== 'places';
        for (const [id, on] of [['canvasWide', board === 'wide'], ['canvasOver', board === 'paint' && Boolean(shown)]]) {
            $(id).hidden = !on;
            if (on && $(id).getAttribute('src') !== shown.url) $(id).src = shown.url;
        }
        this.#fit();
        this.#showSize();
    }

    #showSize() {
        const { canvasImage: image, canvasTool: tool, canvasGrow: grow } = this.values;
        if (!image) {
            $('canvasSize').textContent = '';
            return;
        }
        const size = grown(image, grow);
        const larger = tool === 'extend' && (size.width !== image.width || size.height !== image.height);
        $('canvasSize').textContent = `${image.width} × ${image.height}${larger ? ` → ${size.width} × ${size.height}` : ''}`;
    }

    // The strokes and the waiting variants stay with the step they were made on
    #stash() {
        const { canvasSteps: steps, canvasAt: at, canvasStrokes: strokes, canvasVariants: variants, canvasPicked: picked } = this.values;
        if (!steps[at]) return;
        steps[at] = { ...steps[at], strokes: [...strokes], variants: [...variants], picked };
        // Those of the step being left stay, then those of the latest steps as far as there is room
        let room = KEPT - variants.length;
        for (let index = steps.length - 1; index >= 0; index--) {
            const count = index === at ? 0 : steps[index].variants?.length;
            if (!count) continue;
            if (count > room) steps[index] = { ...steps[index], variants: [] };
            else room -= count;
        }
    }

    // What was found belongs to the step that is being left; the strokes and variants of the
    // step come to the board
    #leave() {
        this.#before = false;
        $('canvasBefore')?.setAttribute('aria-pressed', false);
        const { values } = this;
        const step = values.canvasSteps[values.canvasAt];
        values.canvasVariants = step?.variants ?? [];
        values.canvasPicked = step?.picked ?? 0;
        values.canvasStrokes.length = 0;
        values.canvasStrokes.push(...step?.strokes ?? []);
        values.canvasFound = null;
        values.canvasGrow = { ...NO_GROW };
        values.canvasRatio = '';
        this.studio.fields.canvasRatio.value = '';
        this.#spots?.render();
    }

    // A white sheet of the size of the generation, to sketch on
    async newSheet() {
        const { studio } = this;
        const [width, height] = imageSize(studio.values);
        const sheet = Object.assign(document.createElement('canvas'), { width, height });
        const context = sheet.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
        try {
            const image = await upload(await new Promise((done) => sheet.toBlob(done)), 'canvas-sheet.png');
            this.pictureChanged(image, 'blank');
        } catch (error) {
            studio.status(t('image.loadFailed', { error: error.message }));
            return false;
        }
        // On a sheet there is nothing to redraw in place: the sketch leads the whole picture
        studio.fields.canvasTool.value = 'sketch';
        studio.fields.canvasFollow.value = 'colours';
        studio.save();
        return true;
    }

    // A picture from outside starts a history of its own
    pictureChanged(image, tool = 'original') {
        const { values } = this;
        const closed = this.#setAside(image);
        if (tool === 'original') values.canvasFollow = this.studio.fields.canvasFollow.value = 'patch';
        values.canvasSteps = image ? [{ ...image, tool }] : [];
        values.canvasAt = 0;
        values.canvasImage = image;
        this.#leave();
        this.#changed();
        if (closed && !image) this.studio.status(t('canvas.closedNote'));
    }

    // The work on the board is remembered before another takes its place, unless it is
    // only the very picture that comes
    #setAside(next) {
        const { canvasSteps: steps, canvasAt: at, canvasStrokes: strokes, canvasVariants: variants, canvasPicked: picked } = this.values;
        if (!steps.length) return false;
        // An untouched white sheet is nothing to go back to
        const touched = steps.length > 1 || strokes.length || variants.length;
        if (!touched && (steps[0].tool === 'blank' || steps[0].file === next?.file)) return false;
        // A closed work keeps what waited on its current step only
        const work = { steps: steps.map(({ variants: _, ...step }) => step), at, strokes: [...strokes], variants, picked, follow: this.values.canvasFollow };
        this.values.canvasClosed = [work, ...this.values.canvasClosed].slice(0, CLOSED);
        return true;
    }

    // A closed work comes back as it was left, and the one on the board takes its place
    reopen(index) {
        const { values } = this;
        const work = values.canvasClosed[index];
        if (!work) return;
        values.canvasClosed = values.canvasClosed.filter((other) => other !== work);
        this.#setAside();
        values.canvasFollow = this.studio.fields.canvasFollow.value = work.follow;
        const { file, width, height } = work.steps[work.at];
        values.canvasSteps = work.steps;
        values.canvasAt = work.at;
        values.canvasImage = { file, width, height };
        this.#leave();
        values.canvasStrokes.splice(0, Infinity, ...work.strokes);
        values.canvasVariants = work.variants;
        values.canvasPicked = work.picked;
        this.studio.status('');
        this.#changed();
    }

    // The picture brings its prompt, which redrawing it is told unless another is written
    async take(entry) {
        this.studio.fields.canvasPrompt.value = '';
        await super.take(entry);
    }

    tabChanged() {
        this.#draw();
    }

    // The tool decides which settings are seen and what the button says
    refresh() {
        if (!this.#paint) return;
        const tool = this.values.canvasTool;
        for (const field of document.querySelectorAll('#tabCanvas [data-tool]')) {
            const { follow } = field.dataset;
            field.hidden = !field.dataset.tool.split(' ').includes(tool)
                || Boolean(follow && tool === 'sketch' && follow !== this.values.canvasFollow);
        }
        for (const slider of document.querySelectorAll('#tabCanvas input[type="range"]')) {
            slider.parentElement.querySelector('output').textContent = slider.value;
        }
        this.studio.fields.canvasContext.disabled = this.studio.fields.canvasWhole.checked;
        for (const swatch of $('canvasSwatches').children) swatch.setAttribute('aria-pressed', swatch.title === this.values.canvasColor);
        // The whole picture is redrawn whatever is painted on it
        for (const id of ['canvasMarks', 'canvasSketchLayer']) $(id).hidden = tool === 'whole';
        $('canvasTitle').textContent = t(`canvas.title${capital(tool)}`);
        $('canvasHint').textContent = t(`canvas.hint${capital(tool)}`);
        const leading = tool === 'sketch' && this.values.canvasFollow !== 'patch';
        this.label = t(leading ? 'canvas.runFrom' : `canvas.run${capital(tool)}`);
        const found = this.values.canvasFound;
        $('canvasStale').hidden = tool !== 'places' || !found
            || (found.targets === canvasTargets(this.values) && found.threshold === this.values.canvasThreshold);
        this.#showBoard();
        this.#showCommon();
        if (this.values.tab !== 'canvas') return;
        $('generate').textContent = this.label;
        $('generate').disabled = tool === 'move';
    }

    #changed() {
        this.studio.settings.store();
        this.#draw();
    }

    #draw() {
        if (!this.#paint) return;
        const { values } = this;
        const image = values.canvasImage;
        this.input?.show();
        this.refresh();
        $('canvasDrop').hidden = Boolean(image);
        for (const id of ['canvasBefore', 'canvasSave']) $(id).disabled = !image;
        $('canvasBack').disabled = !image || values.canvasAt < 1;
        this.#drawVariants();
        this.#drawHistory();
    }

    #drawVariants() {
        const { canvasVariants: variants, canvasPicked: picked } = this.values;
        $('canvasVariants').hidden = !variants.length;
        $('canvasSaveAll').hidden = $('canvasDiscardAll').hidden = variants.length < 2;
        $('canvasStrip').replaceChildren(...variants.map((variant, index) => {
            const button = element('button', { type: 'button', title: t('canvas.variant', { count: index + 1 }) });
            button.setAttribute('aria-pressed', index === picked);
            button.append(element('img', { src: variant.url, alt: '' }));
            button.addEventListener('click', () => this.pick(index));
            return button;
        }));
    }

    #drawHistory() {
        const { canvasSteps: steps, canvasAt: at } = this.values;
        $('canvasHistory').replaceChildren(...steps.map((step, index) => {
            const button = element('button', { type: 'button', className: index > at ? 'later' : '' });
            button.setAttribute('aria-pressed', index === at);
            const name = step.tool === 'original' ? t('canvas.original') : t(`canvas.step${capital(step.tool)}`);
            const text = element('span', { textContent: name });
            if (step.note) text.append(element('small', { textContent: t('canvas.variantOf', step.note) }));
            button.append(element('img', { src: viewUrl(step.file), alt: '' }), text);
            button.addEventListener('click', () => this.goTo(index));
            return button;
        }).reverse(), ...this.#closedWorks());
    }

    // The works that were closed, below the history of this one
    #closedWorks() {
        const works = this.values.canvasClosed.map((work, index) => {
            const button = element('button', { type: 'button', title: t('canvas.reopen') });
            const text = element('span', { textContent: t('canvas.closedSteps', { count: work.steps.length }) });
            button.append(element('img', { src: viewUrl(work.steps[work.at].file), alt: '' }), text);
            button.addEventListener('click', () => this.reopen(index));
            return button;
        });
        return works.length ? [element('b', { textContent: t('canvas.closed') }), ...works] : [];
    }

    pick(index) {
        this.values.canvasPicked = index;
        this.#changed();
    }

    // Only the variant looked at goes; the one after it comes to the front
    discard() {
        const { values } = this;
        values.canvasVariants = values.canvasVariants.filter((_, index) => index !== values.canvasPicked);
        values.canvasPicked = Math.max(0, Math.min(values.canvasPicked, values.canvasVariants.length - 1));
        this.#changed();
    }

    // Back or forth in the history, each step with what waited on it
    goTo(index) {
        const { values } = this;
        const step = values.canvasSteps[index];
        if (!step || index === values.canvasAt) return;
        this.#stash();
        values.canvasAt = index;
        values.canvasImage = { file: step.file, width: step.width, height: step.height };
        this.#leave();
        this.#changed();
    }

    // The variant looked at becomes the next step; steps after the current one are gone
    async accept() {
        const { values, studio } = this;
        const variant = values.canvasVariants[values.canvasPicked];
        if (!variant) return;
        let step;
        try {
            const blob = await fetchFile(variant.url);
            if (!blob) {
                values.canvasVariants = [];
                this.#changed();
                studio.status(t('canvas.fileGone'));
                return;
            }
            step = { ...await upload(blob, 'canvas.png'), tool: variant.tool, prompt: variant.prompt, note: { count: values.canvasPicked + 1, total: values.canvasVariants.length } };
        } catch (error) {
            studio.status(t('image.loadFailed', { error: error.message }));
            return;
        }
        // Another picture may have been taken while this one was on its way
        if (!values.canvasVariants.includes(variant)) return;
        this.#stash();
        values.canvasSteps = [...values.canvasSteps.slice(0, values.canvasAt + 1), step].slice(-STEPS);
        values.canvasAt = values.canvasSteps.length - 1;
        values.canvasImage = { file: step.file, width: step.width, height: step.height };
        this.#leave();
        this.#changed();
    }

    // The step as it is goes to the output folder, with the settings in the file
    async keepInGallery() {
        const { studio, values } = this;
        const step = values.canvasSteps[values.canvasAt];
        if (!step) return;
        const { template, ...snapshot } = studio.snapshot(values.seed, values);
        const saved = { ...snapshot, prompt: step.prompt ?? values.prompt, source: step.file };
        if (await studio.runs.send(new SavePipeline({ image: step.file }), saved)) studio.status(t('queue.queued'));
    }

    // Variants go to the output folder, each with the settings that made it; they stay
    // waiting, so that one of them can still be taken further
    async saveVariants(variants) {
        const { studio, values } = this;
        const step = values.canvasSteps[values.canvasAt];
        if (!step) return;
        let saved = 0;
        for (const variant of variants) {
            try {
                const blob = await fetchFile(variant.url);
                // Temporary files of ComfyUI do not outlive its restart
                if (!blob) continue;
                const { file } = await upload(blob, 'canvas.png');
                const snapshot = { ...variant.settings, prompt: variant.prompt, source: step.file };
                if (!await studio.runs.send(new SavePipeline({ image: file }), snapshot)) return;
                saved++;
            } catch (error) {
                studio.status(t('image.loadFailed', { error: error.message }));
                return;
            }
        }
        studio.status(saved ? t('canvas.savedVariants', { count: saved }) : t('canvas.fileGone'));
    }

    build(params) {
        const Kind = params.size ? GenerationPipeline : params.upscale ? UpscalePipeline : params.detail ? DetailPipeline : InpaintPipeline;
        return new Kind(params).previewOnly();
    }

    // The base a variant belongs to, and the size it will come out in
    marks() {
        const { values, image } = this;
        let size = { width: image.width, height: image.height };
        if (values.canvasTool === 'extend') size = grown(image, values.canvasGrow);
        if (values.canvasTool === 'whole') {
            const [width, height] = upscaledSize(image, values.canvasI2iFactor);
            size = { width, height };
        }
        return { canvas: { base: image.file, tool: values.canvasTool, ...size } };
    }

    // A finished run: its picture waits among the variants, if it is of this step
    arrived({ canvas, prompt, ...settings }, picture) {
        const { values } = this;
        if (!picture || canvas.base !== values.canvasImage?.file) return;
        const { tool, width, height } = canvas;
        values.canvasVariants = [...values.canvasVariants, { url: imageUrl(picture), tool, width, height, prompt, settings }];
        // The newest is what was waited for: it comes to the front
        values.canvasPicked = values.canvasVariants.length - 1;
        this.#changed();
    }

    extraTexts() {
        const { canvasTool: tool, canvasFound: found } = this.values;
        return tool === 'places' ? found?.spots.map((spot) => spot.prompt) ?? [] : [];
    }

    // Why the picture cannot be searched for places, null if it can
    #searchProblem() {
        return (!this.studio.capabilities.finder && t('detail.unavailable'))
            || (!this.image && t('canvas.choosePicture'))
            || (!canvasTargets(this.values) && t('detail.chooseTargets'))
            || null;
    }

    async find() {
        const { studio, values } = this;
        studio.save();
        const problem = this.#searchProblem();
        if (problem) {
            studio.status(problem);
            return;
        }
        const search = { canvas: true, file: this.image.file, targets: canvasTargets(values), threshold: values.canvasThreshold };
        const pipeline = new FindPipeline(findParams(asDetail(studio.runValues(values))));
        if (await studio.runs.send(pipeline, { find: search })) studio.status(t('detail.finding'));
    }

    // Asks the detector to mark all that the words name
    async selectByWords() {
        const { studio, values } = this;
        studio.save();
        const targets = values.canvasWords.trim();
        const problem = (!studio.capabilities.finder && t('detail.unavailable'))
            || (!this.image && t('canvas.choosePicture'))
            || (!targets && t('canvas.wordsFirst'));
        if (problem) {
            studio.status(problem);
            return;
        }
        const pipeline = new WordMaskPipeline({
            image: this.image.file, finder: studio.capabilities.finder, targets: counted(targets, NAMED), threshold: values.canvasThreshold,
        });
        if (await studio.runs.send(pipeline, { stencil: { file: this.image.file } })) studio.status(t('detail.finding'));
    }

    // The found mask joins the strokes, so that it can be wiped, added to and taken back
    async stencil(search, picture) {
        const { studio, values } = this;
        if (!picture || this.image?.file !== search.file) return;
        let file;
        try {
            const blob = await fetchFile(imageUrl(picture));
            if (!blob) throw new Error(t('canvas.fileGone'));
            const bitmap = await createImageBitmap(blob);
            const paper = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height })
                .getContext('2d', { willReadFrequently: true });
            paper.drawImage(bitmap, 0, 0);
            if (!paper.getImageData(0, 0, bitmap.width, bitmap.height).data.some((value, i) => i % 4 === 0 && value > 127)) {
                studio.status(t('detail.nothing'));
                return;
            }
            ({ file } = await upload(blob, 'canvas-stencil.png'));
        } catch (error) {
            studio.status(t('image.loadFailed', { error: error.message }));
            return;
        }
        if (this.image?.file !== search.file) return;
        values.canvasStrokes.push({ stencil: file, size: 0, points: [[0, 0]] });
        this.#changed();
        studio.status(t('canvas.wordsDone'));
    }

    // The step before and after, or the step against the variant looked at, under a curtain
    curtain() {
        const { studio, values } = this;
        const variant = values.canvasVariants[values.canvasPicked];
        const step = values.canvasSteps[values.canvasAt];
        const before = variant ? step : values.canvasSteps[0];
        const after = variant ?? step;
        if (!step || (!variant && values.canvasAt < 1)) {
            studio.status(t('canvas.nothingToCompare'));
            return;
        }
        if (this.#before || Math.abs((before.width * after.height) / (before.height * after.width) - 1) > 0.01) {
            this.#before = !this.#before;
            $('canvasBefore').setAttribute('aria-pressed', this.#before);
            studio.status(this.#before ? t('canvas.beforeShown') : '');
            this.#showBoard();
            return;
        }
        studio.viewer.compare(viewUrl(before.file), variant ? variant.url : viewUrl(step.file));
    }

    // The bounds a search has brought and the picture tinted by them
    found({ canvas, ...search }, { width, height, boxes }, overlay) {
        const { values } = this;
        if (this.image?.file !== search.file) return;
        const before = values.canvasFound?.file === search.file ? values.canvasFound.spots : [];
        values.canvasFound = boxes.length ? { ...search, width, height, overlay, spots: carryOver(boxes, before) } : null;
        this.#spots?.render();
        this.#changed();
        this.studio.status(boxes.length ? t('detail.found', { count: boxes.length }) : t('detail.nothing'));
    }

    async run() {
        const { studio, values } = this;
        const tool = values.canvasTool;
        if (tool === 'move') return;
        if (!this.image) {
            studio.status(t('canvas.choosePicture'));
            return;
        }
        if (tool === 'whole') {
            await this.rework();
            return;
        }
        if (tool === 'places') {
            const problem = this.#searchProblem()
                || (values.canvasFound?.spots.every((spot) => spot.skip) && t('detail.allSkipped'));
            if (problem) studio.status(problem);
            else await this.rework();
            return;
        }
        if (tool === 'sketch' && values.canvasFollow !== 'patch') {
            await this.#drawFromSketch();
            return;
        }
        const extending = tool === 'extend';
        if (extending && !Object.values(values.canvasGrow).some(Boolean)) {
            studio.status(t('canvas.growFirst'));
            return;
        }
        let mask;
        let picture = '';
        try {
            // Extending brings a grown picture with its mask; else what was painted is the mask
            const files = extending
                ? await outpaintFiles(await createImageBitmap(await fetchFile(viewUrl(this.image.file))), values.canvasGrow)
                : { mask: await this.#paint.mask(), picture: await this.#paint.sketched() };
            if (!files.mask) {
                studio.status(t('inpaint.paintFirst'));
                return;
            }
            mask = (await upload(files.mask, 'canvas-mask.png')).file;
            if (files.picture) picture = (await upload(files.picture, 'canvas-picture.png')).file;
        } catch (error) {
            studio.status(t('inpaint.maskFailed', { error: error.message }));
            return;
        }
        await this.rework({ canvasMask: mask, canvasSketch: picture, canvasWeights: this.#weights });
    }

    // The whole picture anew, led by the sheet with the sketch on it
    async #drawFromSketch() {
        const { studio } = this;
        let sketch;
        try {
            const drawn = await this.#paint.sketched();
            if (!drawn) {
                studio.status(t('canvas.sketchFirst'));
                return;
            }
            sketch = (await upload(drawn, 'canvas-picture.png')).file;
        } catch (error) {
            studio.status(t('inpaint.maskFailed', { error: error.message }));
            return;
        }
        await this.rework({ canvasSketch: sketch, canvasLineWeights: this.#lineWeights });
    }
}
