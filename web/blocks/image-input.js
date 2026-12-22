// A picture a tab works on: picking, dropping, taking the current result, uploading
// and showing it.

import { fetchFile, upload, viewUrl } from '../comfy/api.js';
import { $ } from '../core/dom.js';
import { t } from '../i18n/index.js';

// The picture among what is being pasted, null without one
export const pastedPicture = (event) => [...event.clipboardData?.items ?? []]
    .find((item) => item.type.startsWith('image/'))?.getAsFile() ?? null;

export class ImageInput {
    // The elements are `<prefix>Drop`, `<prefix>File`, `<prefix>Preview`, `<prefix>Take`
    // and `<prefix>Remove`
    constructor(prefix, { currentResult, get, set, onError }) {
        Object.assign(this, { prefix, get, set, onError });
        this.preview = $(`${prefix}Preview`);
        // Some tabs show it large in the middle as well
        this.view = $(`${prefix}View`);
        this.remove = $(`${prefix}Remove`);
        const [drop, input] = [$(`${prefix}Drop`), $(`${prefix}File`)];

        input.addEventListener('change', () => {
            const [file] = input.files;
            if (file) this.use(file, file.name);
            // So that the same file can be picked again
            input.value = '';
        });
        drop.addEventListener('dragover', (event) => event.preventDefault());
        drop.addEventListener('drop', (event) => {
            event.preventDefault();
            const file = [...event.dataTransfer.files].find((item) => item.type.startsWith('image/'));
            if (file) this.use(file, file.name);
        });
        $(`${prefix}Take`).addEventListener('click', () => {
            const url = currentResult();
            if (!url) return onError(t('image.nothingToTake'));
            this.takeUrl(url);
        });
        this.remove.addEventListener('click', () => {
            set(null);
            this.show();
        });
        this.show();
    }

    show() {
        const image = this.get();
        this.preview.hidden = !image;
        this.remove.hidden = !image;
        if (image) this.preview.src = viewUrl(image.file);
        if (!this.view) return;
        this.view.hidden = !image;
        if (image) this.view.src = this.preview.src;
    }

    async use(blob, name) {
        try {
            this.set(await upload(blob, name));
            this.show();
            // A new picture is what is looked at now, not what came out before
            if (this.view) document.body.classList.remove('show-result');
        } catch (error) {
            this.onError(t('image.loadFailed', { error: error.message }));
        }
    }

    // A picture ComfyUI already serves, such as one from the history
    async takeUrl(url) {
        const name = new URL(url, location.href).searchParams.get('filename') ?? 'result.png';
        const blob = await fetchFile(url);
        if (!blob) return this.onError(t('image.fileGone'));
        await this.use(blob, name);
    }
}
