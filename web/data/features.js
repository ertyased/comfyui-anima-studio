// What the user may switch off: whole pages, and the blocks of the generation page.
// What is off is kept as a list of ids in the setting `off`.

// The pages that can go; the generation page is what the studio is for
export const PAGES = ['scene', 'canvas', 'i2i', 'upscale', 'detail', 'inpaint', 'caption', 'enhance', 'file', 'lists', 'characters', 'library', 'lora'];

// A block of the generation page and the switch that makes it work: off, it does not work
export const BLOCKS = {
    loras: 'lorasOn',
    turboBlock: 'turbo',
    regionsBlock: 'regionsOn',
    controlBlock: 'controlOn',
    referenceBlock: 'refOn',
    autoDetailBlock: 'autoDetail',
    autoUpscaleBlock: 'autoUpscale',
    gridBlock: 'gridOn',
};

export const FEATURES = [...PAGES, ...Object.keys(BLOCKS)];

// The list as it may be kept: only what is known, each once
export const cleanOff = (off) => FEATURES.filter((id) => Array.isArray(off) && off.includes(id));

export const isOff = (values, id) => values.off.includes(id);

// The page to go to when this one is off
export const pageIfOff = (values, id) => (PAGES.includes(id) && isOff(values, id) ? 'generate' : id);

// The settings with every switch of an off block turned off
export function silence(values) {
    for (const [id, name] of Object.entries(BLOCKS)) if (isOff(values, id)) values[name] = false;
    if (isOff(values, 'enhance')) values.enhanceAuto = false;
}
