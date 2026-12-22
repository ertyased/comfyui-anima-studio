// Fingers on the page, as a phone gives them: one finger paints, two zoom and move the picture,
// and two buttons weigh the words chosen in a prompt. Touches are sent to a headless browser
// against a made-up ComfyUI.
//
//     node tests/e2e/touch.mjs
//
// Needs only Node and Edge or Chrome (BROWSER). Exits with 1 when something does not work.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';

import { startComfy } from './fake-comfy.mjs';

const dir = mkdtempSync(join(tmpdir(), 'anima-touch-')).replaceAll('\\', '/');
const comfy = await startComfy();
const BASE = `http://127.0.0.1:${comfy.address().port}`;
const BROWSER = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9337;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function chunk(type, data) {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
}
function picture(width = 320, height = 480) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2, 0, 0, 0], 8);
    const rows = Buffer.alloc(height * (1 + width * 3), 120);
    for (let y = 0; y < height; y++) rows[y * (1 + width * 3)] = 0;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const PICTURE = picture();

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
        send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: PICTURE.toString('base64') });
        return;
    }
    waiting.get(m.id)?.(m.result ?? m.error);
});
const js = async (expression) => (await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, returnByValue: true, awaitPromise: true })).result?.value;
const touch = (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], index) => ({ x, y, id: index + 1 })) });

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Fetch.enable', { patterns: [{ urlPattern: `${BASE}/view*` }] });
const image = { file: 'anima-studio/u.png', width: 320, height: 480 };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('anima_studio', JSON.stringify({ language: 'en', prompt: 'masterpiece, 1girl, witch hat', inpaintImage: ${JSON.stringify(image)} }))` });
await send('Page.navigate', { url: `${BASE}/anima-studio` });
await sleep(5000);

let failed = 0;
const check = (what, ok, detail = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${detail}`);
    if (!ok) failed++;
};
const strokes = () => js("return JSON.parse(localStorage.getItem('anima_studio')).inpaintStrokes?.length ?? 0");
const scale = () => js("return Number(/scale\\(([\\d.]+)\\)/.exec(document.querySelector('#paintView').style.transform)?.[1] ?? 1)");

// ---- the inpaint: paint, then zoom
await js("document.querySelector('#tabs [data-tab=inpaint]').click()");
await sleep(1500);
await js("document.querySelector('#phoneBar [data-pane=result]').click()");
await js("document.querySelector('#paintStage').scrollIntoView({ block: 'center' })");
await sleep(500);
const box = JSON.parse(await js("const r = document.querySelector('#paintStage').getBoundingClientRect(); return JSON.stringify([r.left, r.top, r.width, r.height])"));
const [cx, cy] = [box[0] + box[2] / 2, box[1] + box[3] / 2];
check('the stage is there', box[2] > 100, JSON.stringify(box));

await touch('touchStart', [[cx - 40, cy]]);
for (let i = 1; i <= 6; i++) await touch('touchMove', [[cx - 40 + i * 10, cy + i * 4]]);
await touch('touchEnd', []);
await sleep(300);
check('one finger paints a stroke', (await strokes()) === 1, `strokes ${await strokes()}`);

// Two fingers: the first has begun a stroke, the second takes it back and zooms
await touch('touchStart', [[cx - 30, cy]]);
await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]);
for (let i = 1; i <= 8; i++) await touch('touchMove', [[cx - 30 - i * 8, cy], [cx + 30 + i * 8, cy]]);
await touch('touchEnd', []);
await sleep(300);
const zoomed = await scale();
check('two fingers apart zoom in', zoomed > 1.8, `scale ${zoomed}`);
check('and leave no stroke behind', (await strokes()) === 1, `strokes ${await strokes()}`);

await touch('touchStart', [[cx - 90, cy], [cx + 90, cy]]);
for (let i = 1; i <= 8; i++) await touch('touchMove', [[cx - 90 + i * 8, cy], [cx + 90 - i * 8, cy]]);
await touch('touchEnd', []);
await sleep(300);
check('two fingers together zoom out', (await scale()) < zoomed, `scale ${await scale()}`);

// ---- the weights
await js("document.querySelector('#tabs [data-tab=generate]').click()");
await sleep(1000);
await js("const f = document.querySelector('#form').elements.prompt; f.scrollIntoView({ block: 'center' }); f.focus(); f.setSelectionRange(14, 27)");
await sleep(500);
check('buttons appear by a chosen word', await js("return !document.querySelector('#weightBar').hidden"));
const where = JSON.parse(await js("const r = document.querySelectorAll('#weightBar button')[1].getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2])"));
await touch('touchStart', [where]);
await touch('touchEnd', []);
await sleep(400);
const text = await js("return document.querySelector('#form').elements.prompt.value");
check('the plus weighs it', /\(.*:1\.\d+\)/.test(text), JSON.stringify(text));
await js("document.querySelector('#form').elements.prompt.blur()");
await sleep(300);
check('and they go away with the focus', await js("return document.querySelector('#weightBar').hidden"));

socket.close();
edge.kill();
comfy.close();
await sleep(1500);
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} checks failed` : 'all touch checks passed');
process.exit(failed ? 1 : 0);
