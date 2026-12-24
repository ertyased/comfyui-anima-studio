// The settings page: what belongs to the whole studio and not to one of its blocks.

import { $, element, fill } from '../core/dom.js';
import { BLOCKS, PAGES, cleanOff, isOff } from '../data/features.js';
import { loraServer } from '../comfy/loras.js';
import { resetWidths } from '../blocks/resize.js';
import { t } from '../i18n/index.js';

// Not a page of the bar: a window over whatever page is open, from the gear
export class SettingsPage {
    constructor(studio) {
        this.studio = studio;
        this.dialog = $('tabSettings');
    }

    get values() {
        return this.studio.values;
    }

    // The files of the loaders to choose from; the first choice is what the studio names itself
    setup({ clipFiles, vaeFiles }) {
        const { fields, values } = this.studio;
        for (const [name, files] of [['clipModel', clipFiles], ['vaeModel', vaeFiles]]) {
            fields[name].replaceChildren(new Option(t('settings.byDefault'), ''), ...files.map((file) => new Option(file, file)));
            if (files.includes(values[name])) fields[name].value = values[name];
        }
    }

    mount() {
        const { fields } = this.studio;
        for (const name of ['clipModel', 'vaeModel']) fields[name].addEventListener('change', () => this.studio.components.redraw());
        $('freeMemory').addEventListener('click', async () => {
            const { ok } = await this.studio.api.post('/free', { unload_models: true, free_memory: true });
            $('freeState').textContent = t(ok ? 'settings.freed' : 'net.restart');
        });
        fields.allModels.addEventListener('change', () => {
            this.values.allModels = fields.allModels.checked;
            this.studio.page('generate').showModels();
            this.studio.save();
        });
        fields.blurPreviews.addEventListener('change', () => this.studio.page('generate').setBlur(fields.blurPreviews.checked));
        $('decoderGet').addEventListener('click', () => this.studio.components.start('preview'));
        this.studio.components.watchers.push(() => this.showDecoder());
        $('settingsOpen').addEventListener('click', () => this.open());
        $('settingsClose').addEventListener('click', () => this.dialog.close());
        // A click on the dim around the window closes it
        this.dialog.addEventListener('click', (event) => event.target === this.dialog && this.dialog.close());
        $('widthsReset').addEventListener('click', () => resetWidths(this.studio));
        $('screenReset').addEventListener('click', () => this.#resetScreen());
        $('civitaiKeySave').addEventListener('click', () => this.#saveKey());
        this.#drawFeatures();
    }

    // The way out of a view one is stuck in: the layout goes back to how it began, the
    // prompts, the pictures and the other settings stay
    #resetScreen() {
        Object.assign(this.values, { tab: 'generate', sceneWide: false, barHidden: false, sectionsOpen: [], widths: {} });
        this.studio.settings.store();
        location.reload();
    }

    // Without its file the sharper preview is the plain one, and nothing else would tell
    showDecoder() {
        const file = this.studio.components.stateOf('preview');
        $('decoderSetup').hidden = !file || file.state === 'present';
        if (!file) return;
        $('decoderState').textContent = file.state === 'missing' ? t('settings.decoderMissing') : file.text;
        $('decoderGet').hidden = !['missing', 'error'].includes(file.state);
    }

    open() {
        if (this.dialog.open) return;
        this.dialog.showModal();
        this.#showKey();
    }

    #drawFeatures() {
        const line = (id, label) => {
            const box = element('input', { type: 'checkbox', checked: !isOff(this.values, id) });
            box.addEventListener('change', () => this.#switch(id, box.checked));
            const made = element('label', { className: 'check' });
            made.append(box, ' ', element('span', { textContent: label }));
            return made;
        };
        $('featurePages').replaceChildren(...PAGES.map((id) => line(id, t(`feature.${id}`))));
        $('featureBlocks').replaceChildren(...Object.keys(BLOCKS).map((id) => line(id, t(`feature.${id}`))));
    }

    #switch(id, on) {
        const off = new Set(this.values.off);
        if (on) off.delete(id);
        else off.add(id);
        this.values.off = cleanOff([...off]);
        this.studio.applyFeatures();
    }

    async #showKey() {
        try {
            $('civitaiKeyState').textContent = (await loraServer.hasKey()) ? t('key.set') : t('key.unset');
        } catch (error) {
            $('civitaiKeyState').textContent = error.message;
        }
    }

    async #saveKey() {
        try {
            $('civitaiKeyState').textContent = (await loraServer.setKey($('civitaiKey').value)) ? t('key.set') : t('key.unset');
            $('civitaiKey').value = '';
        } catch (error) {
            $('civitaiKeyState').textContent = error.message;
        }
    }
}
