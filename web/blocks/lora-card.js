// The card of a LoRA: what is known of it, what can be changed, and what can be done
// with it. Drawn into whatever holds it: the side of the library, or a window.

import { fetchPictures } from '../comfy/library.js';
import { loraServer, previewFrom } from '../comfy/loras.js';
import { confirmed } from '../core/confirm.js';
import { button, element, readAsData } from '../core/dom.js';
import { repoint } from '../data/lora-list.js';
import { withoutTags } from '../data/meta.js';
import { hasWord, toggleWord } from '../data/prompt.js';
import { t } from '../i18n/index.js';

const MY_PICTURES = 12;

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const gigabytes = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} ${t('unit.gb')}` : `${Math.round(bytes / 1e6)} ${t('unit.mb')}`);
const thumbnail = (name) => `/anima-studio/library/thumb?${new URLSearchParams({ name })}`;

const labeled = (text, control) => {
    const label = element('label', { textContent: text });
    label.append(control);
    return label;
};

const row = (...parts) => {
    const made = element('div', { className: 'row' });
    made.append(...parts);
    return made;
};

const fold = (title, ...parts) => {
    const made = element('details');
    made.append(element('summary', { textContent: title }), ...parts);
    return made;
};

export class LoraCard {
    #card = null;
    // Counts the shows, so that a late answer does not replace a newer card
    #shows = 0;

    // `onChanged` is told after anything about the LoRAs has changed, `onClose` on ✕, and
    // `onEnlarge`, where there is one, opens the card in a window
    constructor(studio, root, { onChanged = () => {}, onClose, onEnlarge }) {
        Object.assign(this, { studio, root, onChanged, onClose, onEnlarge });
        root.classList.add('card-panel');
    }

    get name() {
        return this.#card?.name;
    }

    async show(name) {
        const id = ++this.#shows;
        const { lora } = this.studio;
        const file = lora.fileOf(name);
        if (!file) return this.#fail(t('card.notFound', { name }));
        try {
            const card = await loraServer.card(file);
            if (id !== this.#shows) return;
            this.#card = card;
            this.#draw();
        } catch (error) {
            if (id === this.#shows) this.#fail(error.message);
        }
    }

    #fail(text) {
        this.#card = null;
        this.root.replaceChildren(element('p', { className: 'hint', textContent: text }), button(t('card.closeLong'), this.onClose));
    }

    #say(text) {
        this.root.querySelector('.card-note').textContent = text;
    }

    // Runs a request, tells how it went and returns its answer, undefined if refused
    async #try(waiting, request) {
        this.#say(waiting);
        try {
            const answer = await request();
            this.#say('');
            return answer;
        } catch (error) {
            this.#say(error.message);
            return undefined;
        }
    }

    async #reload() {
        await this.studio.page('generate').reloadLoras();
        this.onChanged();
    }

    #chosen() {
        return this.studio.values.loras.some((lora) => lora.name === this.#card.name);
    }

    // Puts the LoRA among those of the generation, switched on
    #add() {
        const { studio } = this;
        const { loras } = studio.values;
        let kept = loras.find((lora) => lora.name === this.#card.name);
        if (!kept) {
            const { title, folder, ...entry } = studio.lora.entryOf(this.#card.name);
            loras.push(kept = entry);
        }
        kept.active = true;
        studio.values.lorasOn = true;
        studio.fields.lorasOn.checked = true;
        studio.settings.store();
        studio.page('generate').lorasChanged();
        this.onChanged();
    }

    #toggleGeneration() {
        const { studio } = this;
        if (!this.#chosen()) return this.#add();
        const { loras } = studio.values;
        loras.splice(loras.findIndex((lora) => lora.name === this.#card.name), 1);
        studio.settings.store();
        studio.page('generate').lorasChanged();
        this.onChanged();
        return undefined;
    }

    // The prompt of an example goes to the generation together with the LoRA
    #take({ prompt, negative }) {
        const { studio } = this;
        studio.fields.prompt.value = withoutTags(prompt);
        if (negative) studio.fields.negative.value = withoutTags(negative);
        this.#add();
        studio.save();
        this.onClose();
        studio.showTab('generate');
        studio.status(t('card.promptTaken'));
    }

    #draw() {
        const card = this.#card;
        const { studio } = this;
        const close = button('✕', this.onClose);
        close.title = t('common.close');
        const head = element('header');
        head.append(element('h2', { textContent: card.title }), close);
        if (this.onEnlarge) {
            const enlarge = button('⤢', () => this.onEnlarge(card.name));
            enlarge.title = t('card.enlarge');
            enlarge.className = 'card-wide';
            close.before(enlarge);
        }

        const use = button('', () => {
            this.#toggleGeneration();
            label();
        });
        const compare = button('', () => {
            const { picked } = studio.values.lab;
            const at = picked.indexOf(card.name);
            if (at >= 0) picked.splice(at, 1);
            else picked.push(card.name);
            studio.settings.store();
            label();
        });
        const favorite = button('', async () => {
            const saved = await this.#try(t('card.saving'), () => loraServer.save(card.file, { favorite: !card.favorite }));
            if (!saved) return;
            card.favorite = saved.favorite;
            label();
            await this.#reload();
        });
        const label = () => {
            use.textContent = this.#chosen() ? t('lora.removeFromGen') : t('lora.addToGen');
            use.setAttribute('aria-pressed', this.#chosen());
            const marked = studio.values.lab.picked.includes(card.name);
            compare.textContent = marked ? t('card.compareMarked') : t('card.compare');
            compare.setAttribute('aria-pressed', marked);
            favorite.textContent = card.favorite ? t('card.favoriteOn') : t('card.favoriteOff');
            favorite.setAttribute('aria-pressed', card.favorite);
        };
        label();

        const about = [card.base, card.version, card.creator, gigabytes(card.size), card.folder || t('library.rootFolder')].filter(Boolean);
        const meta = element('p', { className: 'hint', textContent: about.join(', ') });
        if (card.link) meta.append(' ', element('a', { href: card.link, target: '_blank', rel: 'noreferrer', textContent: t('card.civitai') }));

        const show = element('div', { className: 'card-show' });
        show.append(...this.#viewer());
        const side = element('div', { className: 'card-side' });
        side.append(
            row(use, compare, favorite),
            ...this.#words(),
            meta,
            element('p', { className: 'card-note', role: 'status' }),
            this.#editing(),
            this.#myPictures(),
            this.#description(),
            this.#fileActions(),
        );
        // Side by side where there is room for it, one under the other otherwise
        const body = element('div', { className: 'card-body' });
        body.append(show, side);
        this.root.replaceChildren(head, body);
    }

    // The trigger words, each put into the prompt or taken out of it by a press
    #words() {
        const { studio } = this;
        const { words } = this.#card;
        if (!words.length) return [];
        const list = element('div', { className: 'card-words' });
        list.append(...words.map((word) => {
            const chip = button(word, () => {
                studio.fields.prompt.value = toggleWord(studio.fields.prompt.value, word);
                studio.save();
                chip.setAttribute('aria-pressed', hasWord(studio.fields.prompt.value, word));
            });
            chip.setAttribute('aria-pressed', hasWord(studio.fields.prompt.value, word));
            chip.title = t('card.wordToPrompt');
            return chip;
        }));
        return [list];
    }

    // Without a preview the way to one is offered right under the empty place
    #pick() {
        return button(t('card.pickPreview'), () => {
            const pictures = this.root.querySelector('.card-pictures');
            pictures.open = true;
            pictures.scrollIntoView({ block: 'nearest' });
        });
    }

    #editing() {
        const card = this.#card;
        const { studio } = this;
        const own = studio.values.lab.own[card.name] ?? {};
        const input = (value, properties) => element('input', { type: 'text', value, ...properties });
        const area = (value, rows, properties) => element('textarea', { value, rows, ...properties });
        const strength = element('input', { type: 'number', step: '0.05', value: card.strength });
        const clip = element('input', { type: 'number', step: '0.05', value: card.clipStrength });
        const words = area(card.words.join('\n'), Math.min(6, card.words.length + 1));
        const before = area(own.before ?? '', 2);
        const notes = area(card.notes, 3);
        const title = input(card.title);
        const base = input(card.base);
        const tags = input(card.tags.join(', '));

        const save = button(t('common.save'), async () => {
            const number = (field) => (field.value === '' ? null : Number(field.value));
            const saved = await this.#try(t('card.saving'), () => loraServer.save(card.file, {
                title: title.value, base: base.value, notes: notes.value,
                words: lines(words.value), tags: tags.value.split(','),
                strength: number(strength), clipStrength: number(clip),
            }));
            if (!saved) return;
            studio.values.lab.own[card.name] = { ...studio.values.lab.own[card.name], before: before.value };
            Object.assign(card, saved);
            await this.#reload();
            this.#draw();
            this.#say(t('card.saved'));
        });

        const block = element('div', { className: 'card-edit' });
        block.append(
            row(labeled(t('common.strength'), strength), labeled('CLIP', clip)),
            labeled(t('card.words'), words),
            labeled(t('card.before'), before),
            labeled(t('card.notes'), notes),
            fold(t('card.about'), labeled(t('card.title'), title), labeled(t('card.base'), base), labeled(t('card.tags'), tags)),
            save,
        );
        return block;
    }

    // The preview and the examples: one large, the rest in a strip under it with the
    // prompt and settings of the chosen one. Pictures come from Civitai, so they are asked
    // for only on a press
    #viewer() {
        const card = this.#card;
        const { studio } = this;
        const examples = card.examples.filter((example) => example.prompt || example.url);
        const own = studio.lora.preview(card);
        const stage = element('div', { className: 'card-stage' });
        const about = element('div', { className: 'card-example' });
        const strip = element('div', { className: 'card-strip' });
        let shown = false;
        let chosen = -1;
        const media = (example, properties) => {
            const made = element(example.video ? 'video' : 'img', { src: example.url, ...properties });
            made.classList.toggle('blurred', studio.lora.blurred(example.nsfwLevel));
            return made;
        };
        const pictured = (example) => shown && example.url.startsWith('https://');
        const choose = (index) => {
            chosen = index;
            const example = examples[index];
            stage.replaceChildren(example && pictured(example) ? media(example, example.video ? { controls: true } : {}) : own);
            about.replaceChildren();
            if (example?.prompt) {
                const details = [example.seed && `seed ${example.seed}`, example.steps && t('card.exampleSteps', { n: example.steps }), example.cfg && `CFG ${example.cfg}`, example.sampler];
                about.append(
                    element('p', { textContent: example.prompt }),
                    element('small', { textContent: details.filter(Boolean).join(', ') }),
                    button(t('card.takePrompt'), () => this.#take(example)),
                );
            }
            for (const [at, thumb] of [...strip.children].entries()) thumb.setAttribute('aria-pressed', at === chosen);
        };
        const draw = () => {
            strip.replaceChildren(...examples.map((example, index) => {
                const thumb = button(pictured(example) ? '' : String(index + 1), () => choose(chosen === index ? -1 : index));
                if (pictured(example)) thumb.append(media(example, { loading: 'lazy' }));
                return thumb;
            }));
            choose(chosen);
        };
        draw();
        const parts = [stage, ...(card.preview ? [] : [this.#pick()])];
        if (!examples.length) return [...parts, element('p', { className: 'hint', textContent: t('card.noExamples') })];
        const count = element('p', { className: 'hint', textContent: t('card.examples', { count: examples.length }) });
        const pictures = button(t('card.showPictures'), () => {
            pictures.remove();
            shown = true;
            draw();
        });
        return [...parts, count, ...(examples.some((example) => example.url) ? [pictures] : []), strip, about];
    }

    // The pictures of this LoRA from the gallery and from the last comparing; one pressed
    // becomes the preview
    #myPictures() {
        const card = this.#card;
        const grid = element('div', { className: 'card-mine' });
        const note = element('p', { className: 'hint' });
        const block = fold(t('card.mine'), note, grid);
        block.classList.add('card-pictures');
        const compared = this.studio.values.lab.result?.rows.find((each) => each.lora?.name === card.name)?.cells ?? [];
        const choice = (src, request) => {
            const cell = button('', async () => {
                if (!await this.#try(t('card.changingPreview'), request)) return;
                await this.#reload();
                await this.show(card.name);
            });
            cell.title = t('lora.makePreview');
            const img = element('img', { src, alt: '', loading: 'lazy' });
            // Pictures of a comparing are gone after a restart of ComfyUI
            img.addEventListener('error', () => cell.remove());
            cell.append(img);
            return cell;
        };
        let asked = false;
        block.addEventListener('toggle', async () => {
            if (!block.open || asked) return;
            asked = true;
            grid.append(...compared.filter((cell) => cell.url).map((cell) => choice(cell.url, () => previewFrom(card.file, cell.url))));
            try {
                const { items } = await fetchPictures({ lora: card.name, offset: 0, limit: MY_PICTURES });
                grid.append(...items.map(({ name }) => choice(thumbnail(name), () => loraServer.setPreview(card.file, { picture: name }))));
                note.textContent = grid.children.length ? t('card.mineHint')
                    : t('card.mineNone');
            } catch (error) {
                note.textContent = error.message;
            }
        });
        return block;
    }

    #description() {
        const { description, versionNotes, path } = this.#card;
        return fold(
            t('card.description'),
            element('p', { className: 'card-text', textContent: [versionNotes, description].filter(Boolean).join('\n\n') || t('card.noDescription') }),
            element('p', { className: 'hint', textContent: path }),
        );
    }

    #fileActions() {
        const card = this.#card;
        const { studio } = this;
        const file = element('input', { type: 'file', accept: 'image/*' });
        file.addEventListener('change', async () => {
            const [chosen] = file.files;
            if (!chosen) return;
            const done = await this.#try(t('card.changingPreview'), async () => loraServer.setPreview(card.file, { data: await readAsData(chosen) }));
            if (!done) return;
            await this.#reload();
            await this.show(card.name);
        });
        const fetchInfo = button(t('card.refetch'), async () => {
            if (!await this.#try(t('card.askingCivitai'), () => loraServer.fetchInfo(card.file))) return;
            await this.#reload();
            await this.show(card.name);
        });

        // A new name or place: the choices of the studio follow, and the card opens there
        const changed = async (waiting, request) => {
            const moved = await this.#try(waiting, request);
            if (!moved) return;
            repoint(studio.values, card.name, moved.name);
            await this.#reload();
            await this.show(moved.name);
        };
        const name = element('input', { type: 'text', value: card.name.split('/').pop() });
        const rename = button(t('card.rename'), () => changed(t('card.renaming'), () => loraServer.rename(card.file, name.value)));

        const root = element('select');
        const folder = element('input', { type: 'text', value: card.folder, placeholder: t('library.rootFolder') });
        const known = element('datalist', { id: `folders-${this.#shows}` });
        folder.setAttribute('list', known.id);
        const move = button(t('card.move'), () => changed(t('card.moving'), () => loraServer.move(card.file, root.value, folder.value)));
        const block = fold(t('card.file'), labeled(t('card.previewFile'), file), fetchInfo,
            row(labeled(t('card.fileName'), name), rename),
            labeled(t('download.root'), root), row(labeled(t('download.folder'), folder), move), known);
        let roots = [];
        const offer = () => known.replaceChildren(...(roots.find((each) => each.root === root.value)?.folders ?? []).map((value) => element('option', { value })));
        root.addEventListener('change', offer);
        block.addEventListener('toggle', async () => {
            if (!block.open || roots.length) return;
            roots = await this.#try('', () => loraServer.folders()) ?? [];
            root.replaceChildren(...roots.map((each) => new Option(each.root, each.root)));
            root.value = card.root;
            offer();
        });

        const remove = button(t('card.trash'), async () => {
            if (!confirmed(remove, t('common.confirmDelete'))) return;
            if (!await this.#try(t('card.deleting'), () => loraServer.remove(card.file))) return;
            repoint(studio.values, card.name);
            await this.#reload();
            this.onClose();
        });
        remove.className = 'danger';
        block.append(remove);
        return block;
    }
}
