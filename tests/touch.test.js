import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Fingers } from '../web/core/touch.js';

const touch = (pointerId, clientX, clientY, pointerType = 'touch') => ({ pointerId, clientX, clientY, pointerType });

test('counts only touching fingers', () => {
    const fingers = new Fingers();
    assert.equal(fingers.down(touch(1, 0, 0, 'mouse')), false);
    assert.equal(fingers.down(touch(2, 0, 0, 'pen')), false);
    assert.equal(fingers.down(touch(3, 10, 10)), true);
    assert.equal(fingers.count, 1);
});

test('gives the distance and the middle of two fingers, and follows them', () => {
    const fingers = new Fingers();
    fingers.down(touch(1, 0, 0));
    fingers.down(touch(2, 30, 40));
    assert.deepEqual(fingers.pair, { distance: 50, x: 15, y: 20 });
    assert.equal(fingers.move(touch(2, 60, 80)), true);
    assert.deepEqual(fingers.pair, { distance: 100, x: 30, y: 40 });
    assert.equal(fingers.move(touch(9, 1, 1)), false);
});

test('forgets a finger that is lifted', () => {
    const fingers = new Fingers();
    fingers.down(touch(1, 0, 0));
    fingers.down(touch(2, 5, 5));
    fingers.up(touch(1, 0, 0));
    assert.equal(fingers.count, 1);
    fingers.up(touch(2, 5, 5));
    assert.equal(fingers.count, 0);
});
