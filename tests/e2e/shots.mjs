// Takes the pictures of the README: the main pages on a desktop and on a phone, against a
// made-up ComfyUI that answers with the pictures of a folder.
//
//     node tests/e2e/shots.mjs <pictures folder> <out folder> [en|ru]
//
// The pictures are every *.jpg of the first folder, in the order of their names. The raw
// screenshots land in the second one; docs/images/make.py puts them into their frames.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startComfy } from './fake-comfy.mjs';

const [source, out, language = 'en'] = process.argv.slice(2);
if (!source || !out) throw new Error('node tests/e2e/shots.mjs <pictures folder> <out folder> [en|ru]');
mkdirSync(out, { recursive: true });
const pictures = readdirSync(source).filter((name) => name.endsWith('.jpg')).sort().map((name) => readFileSync(join(source, name)));
const dir = mkdtempSync(join(tmpdir(), 'anima-shots-')).replaceAll('\\', '/');
const comfy = await startComfy();
const BASE = `http://127.0.0.1:${comfy.address().port}`;
const BROWSER = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9336;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ---------------- what the made-up ComfyUI holds ----------------
const PROMPTS = [
    'yor forger, spy x family, adult, black sweater dress, rose garden, night, moonlight',
    'makima (chainsaw man), adult, white shirt, black necktie, office window, sunset',
    'gojou satoru, jujutsu kaisen, adult, white hair, city rooftop, blue sky',
    'spike spiegel, cowboy bebop, adult, blue suit, neon bar, smoke',
    'tifa lockhart, adult, leather jacket, cafe counter, warm light',
    'kusanagi motoko, ghost in the shell, adult, tactical jacket, neon city, rain',
    'roronoa zoro, one piece, adult, green coat, katana, ship deck, ocean',
    'levi (shingeki no kyojin), adult, dark jacket, old library, holding a teacup',
].map((text) => `masterpiece, best quality, score_7, safe, ${text}`);
// The newest picture of the library is the first of the folder; a LoRA takes the one of its number
const pictureOf = (key) => {
    const number = Number(key.match(/(\d+)\D*$/)?.[1] ?? 1);
    return pictures[(key.startsWith('lora') ? number : pictures.length - number + (key.startsWith('u.') ? 1 : 0)) % pictures.length];
};
const entries = pictures.map((_, index) => ({
    name: `AnimaStudio_${String(pictures.length - index).padStart(5, '0')}_.png`,
    mtime: 1.7e9 - index * 600,
    favorite: index % 5 === 1,
    texts: { anima_studio: JSON.stringify({ prompt: PROMPTS[index % PROMPTS.length], negative: 'worst quality, low quality, blurry', seed: 100 + index, steps: 25, cfg: 4, ratio: '2:3', megapixels: 1 }) },
}));
const LORAS = ['Ink wash', 'Soft watercolor', 'Cel shading', 'Film grain', 'Pastel sky', 'Rim light', 'Line art', 'Gouache'];
const loras = LORAS.map((title, index) => ({
    name: `anima/lora-${index}`, file: `anima\\lora-${index}.safetensors`, folder: 'anima', title, base: 'Anima',
    tags: [['style', 'lighting'][index % 2]], words: [`${title.toLowerCase().replace(' ', '_')}`], strength: 0.8, clipStrength: 0.8,
    preview: `/anima-studio/loras/preview?name=lora-${index}`, nsfwLevel: 0, favorite: index === 2,
}));

function answer(url) {
    const { pathname, searchParams } = new URL(url);
    const json = (body) => ({ status: 200, type: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/view') return { status: 200, type: 'image/jpeg', body: pictureOf(searchParams.get('filename') ?? '') };
    if (pathname === '/anima-studio/library') return json({ total: entries.length, items: entries });
    if (pathname === '/anima-studio/library/thumb') return { status: 200, type: 'image/jpeg', body: pictureOf(searchParams.get('name') ?? '') };
    if (pathname === '/anima-studio/loras') return json({ items: loras });
    if (pathname === '/anima-studio/loras/folders') return json({ roots: [{ root: 'loras', folders: ['anima'] }] });
    if (pathname === '/anima-studio/loras/downloads') return json({ jobs: [] });
    if (pathname === '/anima-studio/loras/preview') return { status: 200, type: 'image/jpeg', body: pictureOf(searchParams.get('name') ?? '') };
    if (pathname.startsWith('/anima-studio/loras/') || pathname.startsWith('/anima-studio/library/')) return json({});
    return null;
}

// ---------------- the browser ----------------
const edge = spawn(BROWSER, ['--headless=new', '--disable-extensions', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}/edge`, 'about:blank']);
await sleep(3000);
const [page] = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((item) => item.type === 'page');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((done) => socket.addEventListener('open', done));
let id = 0;
const waiting = new Map();
const send = (method, params = {}) => new Promise((done) => {
    waiting.set(++id, done);
    socket.send(JSON.stringify({ id, method, params }));
});
socket.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', m.params.exceptionDetails.exception?.description?.slice(0, 200));
    if (m.method === 'Fetch.requestPaused') {
        const reply = answer(m.params.request.url);
        if (!reply) send('Fetch.continueRequest', { requestId: m.params.requestId });
        else {
            send('Fetch.fulfillRequest', {
                requestId: m.params.requestId, responseCode: reply.status,
                responseHeaders: [{ name: 'Content-Type', value: reply.type }, { name: 'Cache-Control', value: 'no-store' }],
                body: Buffer.from(reply.body).toString('base64'),
            });
        }
        return;
    }
    waiting.get(m.id)?.(m.result ?? m.error);
});
const js = async (expression) => (await send('Runtime.evaluate', { expression: `{ ${expression} }`, returnByValue: true, awaitPromise: true })).result?.value;
await send('Runtime.enable');
await send('Page.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Fetch.enable', { patterns: ['/view*', '/anima-studio/library*', '/anima-studio/loras*'].map((path) => ({ urlPattern: `${BASE}${path}` })) });

const image = { file: 'anima-studio/u.png', width: 616, height: 904 };
const settings = (phone) => ({
    language, prompt: PROMPTS[0], randomSeed: false, seed: 107, lorasOn: false,
    sectionsOpen: phone ? [0] : [0, 1, 2], inpaintImage: image, canvasImage: image, upscaleImage: image, detailImage: image,
    inpaintPrompt: 'a white winter coat with a fur collar',
    // The whole of the dress is painted over, to be drawn anew
    inpaintStrokes: [{ size: 120, erase: false, points: [[205, 455], [410, 450], [215, 540], [405, 545], [225, 635], [400, 640], [235, 735], [395, 740], [240, 830], [390, 835]] }],
    loras: [], ...(phone ? {} : {}),
});
let scriptId;
async function open(width, height, factor, mobile, phone) {
    if (scriptId) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: factor, mobile });
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 5 });
    ({ identifier: scriptId } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.clear(); localStorage.setItem('anima_studio', ${JSON.stringify(JSON.stringify(settings(phone)))})` }));
    await send('Page.navigate', { url: `${BASE}/anima-studio` });
    await sleep(5000);
}
async function shoot(name, tab, extra = '') {
    await js(`document.querySelector('#settingsClose')?.click(); document.querySelector('#tabs [data-tab=${tab}]').click(); ${extra}`);
    await sleep(1800);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${out}/${name}.${language}.png`, Buffer.from(data, 'base64'));
    console.log('shot', name, language);
}

await open(1440, 900, 1.5, false, false);
await shoot('desktop-generate', 'generate');
await shoot('desktop-inpaint', 'inpaint');
await shoot('desktop-canvas', 'canvas');
await shoot('desktop-library', 'library');

await open(390, 844, 3, true, true);
await shoot('phone-generate', 'generate');
// The pictures are in the pane of the result
const result = "document.querySelector('#phoneBar [data-pane=result]').click();";
await shoot('phone-library', 'library', result);
await shoot('phone-inpaint', 'inpaint', result);

socket.close();
edge.kill();
comfy.close();
await sleep(1500);
rmSync(dir, { recursive: true, force: true });
process.exit(0);
