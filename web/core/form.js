// Keeps the fields of the form and the settings of the same names alike. The kind of
// a setting tells how its field is read.

import { DEFAULTS } from './settings.js';

// The number of runs is one field for several settings; the choice of a grid is kept
// only when the user makes it
const APART = ['runs', 'gridParam'];
// The count of runs of these tabs is their own
const OWN_RUNS = ['scene', 'canvas', 'i2i', 'upscale', 'detail', 'inpaint'];

export class SettingsForm {
    constructor(element, settings) {
        this.element = element;
        this.fields = element.elements;
        this.settings = settings;
    }

    get #names() {
        const names = [...this.fields].map((field) => field.name).filter((name) => Object.hasOwn(DEFAULTS, name));
        return [...new Set(names)].filter((name) => !APART.includes(name));
    }

    get #runsKey() {
        return OWN_RUNS.includes(this.settings.values.tab) ? `${this.settings.values.tab}Runs` : 'runs';
    }

    runCount() {
        return Math.max(1, Math.round(this.settings.values[this.#runsKey]) || 1);
    }

    read() {
        const { values } = this.settings;
        for (const name of this.#names) {
            const field = this.fields[name];
            if (typeof DEFAULTS[name] === 'boolean') values[name] = field.checked;
            else values[name] = typeof DEFAULTS[name] === 'number' ? Number(field.value) : field.value;
        }
        values[this.#runsKey] = Number(this.fields.runs.value);
        Object.assign(this.settings.preset(), { steps: Number(this.fields.steps.value), cfg: Number(this.fields.cfg.value) });
        this.settings.turboPreset().turboStrength = Number(this.fields.turboStrength.value);
    }

    write() {
        const { values } = this.settings;
        this.fields.turbo.disabled = values.turboLora === '';
        for (const name of this.#names) {
            const field = this.fields[name];
            if (typeof DEFAULTS[name] === 'boolean') {
                field.checked = values[name] && !field.disabled;
            } else if (field.options) {
                // A model that is gone leaves the current choice
                if ([...field.options].some((option) => option.value === String(values[name]))) field.value = values[name];
            } else {
                field.value = values[name];
            }
        }
        this.showRuns();
        this.showPreset();
    }

    showRuns() {
        this.fields.runs.value = this.settings.values[this.#runsKey];
    }

    showPreset() {
        const { steps, cfg } = this.settings.preset();
        this.fields.steps.value = steps;
        this.fields.cfg.value = cfg;
        this.fields.turboStrength.value = this.settings.turboPreset().turboStrength;
    }

    // A wrong value in a field that is on the screen; hidden ones do not matter
    wrongField() {
        return [...this.fields].find((field) => field.willValidate && !field.validity.valid && field.offsetParent);
    }

    // Collapsible blocks stay as the user left them. At first one is open if its switch is
    // on, and flipping the switch opens or closes it
    restoreBlocks() {
        const { values } = this.settings;
        for (const block of this.element.querySelectorAll('details[id]')) {
            const flip = block.querySelector('summary input[type="checkbox"]');
            block.open = values.shown[block.id] ?? Boolean(flip && values[flip.name]);
            flip?.addEventListener('change', () => {
                block.open = flip.checked;
            });
            block.addEventListener('toggle', () => {
                values.shown[block.id] = block.open;
                this.settings.store();
            });
        }
        // A wrong value inside a closed block would block the start without a word
        this.element.addEventListener('invalid', (event) => event.target.closest('details')?.setAttribute('open', ''), true);
    }
}
