// Opens every tab of the studio the way a phone would (a narrow screen, touch, no hover) in a
// headless browser against a made-up ComfyUI, takes a picture of each and measures what does
// not fit: a page wider than the screen, and things to press that are too small for a finger.
//
//     node tests/e2e/phone.mjs <folder for the pictures> [width] [height]
//
// Needs only Node and Edge or Chrome (BROWSER). Exits with 1 when something does not fit.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { deflateSync, crc32 } from 'node:zlib';

import { startComfy } from './fake-comfy.mjs';

const [out, wide = '390', high = '844'] = process.argv.slice(2);
if (!out) throw new Error('Where to put the pictures: node tests/e2e/phone.mjs folder [width] [height]');
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'anima-phone-')).replaceAll('\\', '/');
const comfy = await startComfy();
const BASE = `http://127.0.0.1:${comfy.address().port}`;
const BROWSER = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const PORT = 9334;

// A picture to stand in for every picture the page asks for: a gradient, 320 x 480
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
    const rows = Buffer.alloc(height * (1 + width * 3));
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) rows.set([60 + (x * 120) / width, 70 + (y * 120) / height, 140], y * (1 + width * 3) + 1 + x * 3);
    }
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
        send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'image/png' }, { name: 'Cache-Control', value: 'no-store' }], body: PICTURE.toString('base64') });
        return;
    }
    waiting.get(m.id)?.(m.result ?? m.error);
});
const js = async (expression) => (await send('Runtime.evaluate', { expression: `{ ${expression} }`, returnByValue: true, awaitPromise: true })).result?.value;

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: Number(wide), height: Number(high), deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Fetch.enable', { patterns: [{ urlPattern: `${BASE}/view*` }] });
// Every tab that takes a picture has one, and the inpaint has a stroke on it
const image = { file: 'anima-studio/u.png', width: 320, height: 480 };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('anima_studio', JSON.stringify({ language: 'ru', prompt: 'masterpiece, safe, 1girl, witch hat, forest',
    upscaleImage: ${JSON.stringify(image)}, detailImage: ${JSON.stringify(image)}, captionImage: ${JSON.stringify(image)}, i2iImage: ${JSON.stringify(image)},
    inpaintImage: ${JSON.stringify(image)}, controlImage: ${JSON.stringify(image)}, canvasImage: ${JSON.stringify(image)},
    inpaintStrokes: [{ size: 40, erase: false, points: [[160, 200], [200, 260]] }] }))` });
await send('Page.navigate', { url: `${BASE}/anima-studio` });
await sleep(5000);

// What does not fit, by what is on the screen now
const measure = () => js(`
    const width = innerWidth;
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && e.offsetParent !== null; };
    const name = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase()) + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : '') + ' "' + (e.innerText || e.value || e.title || '').trim().slice(0, 24) + '"';
    const small = [...document.querySelectorAll('button, select, input:not([type=hidden]), summary, [role=tab], label.chip, a[href]')]
        .filter(seen).filter((e) => { const r = e.getBoundingClientRect(); const box = e.closest('label') && e.type !== 'text' && e.type !== 'number' ? e.closest('label').getBoundingClientRect() : r; return Math.max(box.height, r.height) < 36 || Math.max(box.width, r.width) < 36; })
        .map(name);
    const wider = [...document.querySelectorAll('body *')].filter(seen).filter((e) => e.getBoundingClientRect().right > width + 1 && !e.closest('#tabs section > div, #canvasRail, #canvasTop, #history, #films')).map(name);
    JSON.stringify({ overflow: document.documentElement.scrollWidth - width, wider: [...new Set(wider)].slice(0, 12), small: [...new Set(small)].slice(0, 25), smallCount: small.length });`);

let bad = 0;
const tabs = await js(`JSON.stringify([...document.querySelectorAll('#tabs [data-tab]')].map((b) => b.dataset.tab))`);
const shoot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(`${out}/${name}.png`, Buffer.from(data, 'base64'));
    const m = JSON.parse(await measure());
    const full = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(`${out}/${name}-full.png`, Buffer.from(full.data, 'base64'));
    const problem = m.overflow > 0 || m.wider.length > 0;
    if (problem) bad++;
    console.log(`${problem ? 'WIDE ' : 'ok   '} ${name.padEnd(12)} overflow ${m.overflow}px  small targets ${m.smallCount}`);
    if (m.wider.length) console.log('       wider than the screen:', m.wider.join(' | '));
    if (m.smallCount) console.log('       small:', m.small.slice(0, 8).join(' | '));
};

await shoot('start');
for (const name of JSON.parse(tabs)) {
    await js(`document.querySelector('#tabs [data-tab=${name}]').click()`);
    await sleep(900);
    await shoot(name);
}
await js(`document.querySelector('#settingsOpen').click()`);
await sleep(700);
await shoot('settings');
await js(`document.querySelector('#settingsClose').click(); document.querySelector('#tabs [data-tab=generate]').click(); document.querySelector('#queueToggle').click()`);
await sleep(700);
await shoot('queue');

socket.close();
edge.kill();
comfy.close();
await sleep(1500);
rmSync(dir, { recursive: true, force: true });
console.log(bad ? `${bad} screens do not fit` : 'all screens fit');
process.exit(bad ? 1 : 0);
