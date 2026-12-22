// Templates in a prompt: {list name} stands for a random line of that list, {a|b|c} for one
// of the variants written in place, {>list name} for the lines of a list one after another.
// A line may hold templates of its own.

const INNERMOST = /\{([^{}]*)\}/;

export const listKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

// {>list name} takes the lines of the list in order
const ORDERED = /^\s*>/;
const listName = (body) => listKey(body.replace(ORDERED, ''));

// The lists the texts themselves take in order
export const orderedIn = (texts) => [...new Set(texts.flatMap((text) => [...String(text ?? '').matchAll(/\{\s*>([^{}|]*)\}/g)]
    .map(([, name]) => listKey(name))))];

// The line of a list at a position, counted from 0; past the end it starts over
const lineAt = (lines, position) => lines[(position ?? 0) % lines.length];

// Lines that can be picked; an empty one or a # comment cannot
export const linesOf = (text) => text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));

// A choice between fewer options than this is dealt like cards, where a streak is seen
const DEALT_BELOW = 10;

const byKey = (lists) => new Map(Object.entries(lists).map(([name, text]) => [listKey(name), linesOf(text)]));

// The same seed gives the same picks, so that a picture can be made again
function seeded(seed) {
    let state = (seed % 2 ** 32 ^ Math.floor(seed / 2 ** 32)) >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), state | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    };
}

// The options not dealt yet. With none left the deck starts over, not with the one dealt last
function undealt(options, dealt) {
    const left = [...options];
    for (const option of dealt) {
        const at = left.indexOf(option);
        if (at >= 0) left.splice(at, 1);
    }
    if (left.length) return left;
    const last = dealt.at(-1);
    dealt.length = 0;
    const others = options.filter((option) => option !== last);
    return others.length ? others : [...options];
}

// A function that fills the templates of the texts of one run. With a `deck`, kept from run
// to run, no option of a small choice comes again before the others have had their turn
export function expander(lists, seed, deck) {
    const known = byKey(lists);
    const random = seeded(seed);
    // A list named twice gives two different lines, until it runs out
    const taken = new Map();
    const pick = (options) => options[Math.floor(random() * options.length)];

    // One of the options of a template; `avoid` are lines this run already has
    function draw(slot, options, avoid) {
        const dealt = deck && options.length < DEALT_BELOW ? (deck[slot] ??= []) : null;
        const left = dealt ? undealt(options, dealt) : options;
        const fresh = avoid ? left.filter((option) => !avoid.has(option)) : left;
        const chosen = pick(fresh.length ? fresh : left);
        dealt?.push(chosen);
        return chosen;
    }

    function choose(body, whole, inOrder) {
        if (body.includes('|')) {
            const variants = body.split('|').map((variant) => variant.trim());
            return draw(variants.join('|'), variants);
        }
        const key = listName(body);
        const lines = known.get(key);
        // An unknown name stays as written
        if (!lines?.length) return whole;
        if (ORDERED.test(body)) return inOrder(key, lines);
        const used = taken.get(key) ?? new Set();
        taken.set(key, used);
        if (used.size === lines.length) used.clear();
        const line = draw(`{${key}}`, lines, used);
        used.add(line);
        return line;
    }

    // `inOrder` says which line of a list taken in order is this run's
    return (text, inOrder = (key, lines) => lines[0]) => {
        let result = text;
        let from = 0;
        // The cap ends a list that names itself
        for (let step = 0; step < 200; step++) {
            const found = INNERMOST.exec(result.slice(from));
            if (!found) break;
            const at = from + found.index;
            const chosen = choose(found[1], found[0], inOrder);
            if (chosen === found[0]) {
                from = at + found[0].length;
                continue;
            }
            result = result.slice(0, at) + chosen + result.slice(at + found[0].length);
            from = 0;
        }
        return result;
    };
}

// Names the texts ask for that have no list, or only an empty one
export function missingLists(texts, lists) {
    const known = byKey(lists);
    const missing = new Set();
    const seen = new Set();
    const waiting = [...texts];
    while (waiting.length) {
        let text = waiting.pop();
        for (let found; (found = INNERMOST.exec(text));) {
            let [whole, body] = found;
            let from = found.index;
            const variants = body.includes('|');
            // {{naruto|bleach}} picks which list to draw from: each of them is asked for
            const names = variants && text[from - 1] === '{' && text[from + whole.length] === '}';
            if (names) {
                from--;
                whole = `{${whole}}`;
            }
            for (const name of names || !variants ? body.split('|') : []) {
                const key = listName(name);
                if (!known.get(key)?.length) {
                    missing.add(key);
                } else if (!seen.has(key)) {
                    seen.add(key);
                    waiting.push(...known.get(key));
                }
            }
            const left = variants && !names ? body.replaceAll('|', ' ') : ' ';
            text = text.slice(0, from) + left + text.slice(from + whole.length);
        }
    }
    return [...missing];
}

// The settings of one run with the templates of every prompt filled in. `order` has the
// position of each list taken in order in `at`; a list met in one of the fields `moves`
// is moved on by one, once a run, whatever the number of places it is named in
export function expandSettings(settings, lists, seed, decks, { at = {}, moves = [] } = {}) {
    const met = new Map();
    const inOrder = (field) => (key, lines) => {
        if (moves.includes(field)) met.set(key, lines.length);
        return lineAt(lines, at[key]);
    };
    // Each field has a deck of its own: a prompt that is not used now deals nothing from it
    const expanders = new Map();
    const shared = !decks && expander(lists, seed);
    const of = (field) => {
        if (!shared && !expanders.has(field)) expanders.set(field, expander(lists, seed, decks[field] ??= {}));
        const expand = shared || expanders.get(field);
        return (text) => expand(text, inOrder(field));
    };
    // The prompt goes first: what it gets does not depend on the other fields
    const filled = Object.fromEntries(['prompt', 'negative', 'detailStyle', 'detailPrompt', 'inpaintPrompt', 'upscalePrompt', 'i2iPrompt', 'canvasPrompt', 'regionsPrefix']
        .map((name) => [name, of(name)(settings[name] ?? '')]));
    const spotted = (found) => found && {
        ...found,
        spots: found.spots.map((spot) => ({ ...spot, prompt: of('spots')(spot.prompt ?? '') })),
    };
    const detailFound = spotted(settings.detailFound);
    const canvasFound = spotted(settings.canvasFound);
    const regions = settings.regions?.map((block) => ({ ...block, text: of('regions')(block.text ?? '') }));
    // The scene comes last: it takes nothing from what the other fields get
    const common = settings.sceneCommon === undefined ? undefined : of('sceneCommon')(settings.sceneCommon);
    const figures = settings.sceneItems?.map((item) => ({
        ...item,
        text: of('sceneItems')(item.text ?? ''),
        action: of('sceneItems')(item.action ?? ''),
    }));
    for (const [key, length] of met) at[key] = ((at[key] ?? 0) % length + 1) % length;
    return { ...settings, ...filled, detailFound, canvasFound, ...(regions && { regions }),
        ...(common !== undefined && { sceneCommon: common }), ...(figures && { sceneItems: figures }) };
}

// The prompts as they were written, where filling them changed something
export function templateOf(written, filled) {
    const changed = Object.entries(written).filter(([name, text]) => text !== filled[name]);
    return changed.length ? Object.fromEntries(changed) : null;
}
