import { reset } from './browser.js';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { EndlessLoop } from '../web/blocks/endless.js';
import { fakeStudio } from './studio.js';

beforeEach(reset);

// Lets the promises of a step run through
const settle = () => new Promise((done) => setImmediate(done));

function setup(values) {
    const studio = fakeStudio(values);
    studio.fields.randomSeed.checked = values.randomSeed;
    const generator = {
        problem: () => null,
        varied: 'seed',
        generation: async (seed) => ({ pipeline: { graph: { seed } }, snapshot: { seed } }),
    };
    return { studio, generator, loop: new EndlessLoop(studio, generator) };
}

test('queues the next picture only when the last one has arrived', async () => {
    const { studio, loop } = setup({ randomSeed: true });
    loop.toggle();
    await settle();
    assert.equal(studio.sent.length, 1);
    loop.ended('another run', true);
    await settle();
    assert.equal(studio.sent.length, 1);
    loop.ended('run-1', true);
    await settle();
    assert.equal(studio.sent.length, 2);
    loop.stop();
});

test('gives up when its run fails', async () => {
    const { studio, loop } = setup({ randomSeed: true });
    loop.toggle();
    await settle();
    loop.ended('run-1', false);
    await settle();
    assert.equal(loop.on, false);
    assert.equal(studio.sent.length, 1);
});

test('waits when a fixed seed would draw the same picture again', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { studio, loop } = setup({ randomSeed: false, seed: 4 });
    loop.toggle();
    await settle();
    loop.ended('run-1', true);
    await settle();
    assert.equal(studio.sent.length, 1);
    assert.match(studio.said.at(-1), /seed зафиксирован/);
    // The settings change, and it goes on by itself
    studio.values.seed = 5;
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(studio.sent.length, 2);
    loop.stop();
});
