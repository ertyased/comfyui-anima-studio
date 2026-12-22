import assert from 'node:assert/strict';
import test from 'node:test';

import './browser.js';
import { referenceOf, shrunkSize } from '../web/blocks/reference.js';
import { GenerationPipeline } from '../web/pipelines/generation.js';
import { runOf } from '../web/pages/run.js';

const run = runOf({ model: 'anima.safetensors', loras: [], prompt: 'a cafe', negative: '', seed: 1, steps: 10, cfg: 1, sampler: 'er_sde', scheduler: 'simple' });
const values = { refOn: true, refKind: 'adapter', refFidelity: 1, refImage: { file: 'a.png' }, refImage2: null, refModel: 'anima_ref_adapter_v2_r64.safetensors', refStrength: 1, refGuidance: 1 };
const draw = (reference) => new GenerationPipeline({ run, size: [832, 1216], reference, detail: null, upscale: null, control: null }).graph;

test('draws the character of a picture, or of two side by side', () => {
    assert.equal(referenceOf({ ...values, refOn: false }), null);
    assert.equal(referenceOf({ ...values, refImage: null }), null);
    const one = draw(referenceOf(values));
    assert.deepEqual(one.sampler.inputs.model, ['reference', 0]);
    assert.deepEqual([one.reference.inputs.image, one.reference.inputs.ref_guidance], [['reference_image', 0], 1]);
    const two = draw(referenceOf({ ...values, refImage2: { file: 'b.png' } }));
    assert.deepEqual([two.references.class_type, two.reference.inputs.image], ['ImageStitch', ['references', 0]]);
    assert.equal(draw(null).reference, undefined);
});

test('draws by SnapRef from the files themselves, each a character of its own', () => {
    const snap = { ...values, refKind: 'snapref', refModel: 'snapref_v3.safetensors', refFidelity: 0.8 };
    const one = draw(referenceOf(snap));
    assert.deepEqual([one.reference.class_type, one.reference.inputs.reference, one.reference.inputs.fidelity], ['SnapRefSimple', 'a.png', 0.8]);
    assert.deepEqual([one.reference_image, one.reference.inputs.two_characters], [undefined, undefined]);
    assert.deepEqual(one.sampler.inputs.model, ['reference', 0]);
    const two = draw(referenceOf({ ...snap, refImage2: { file: 'b.png' } }));
    assert.deepEqual([two.reference.inputs.reference_2, two.reference.inputs.two_characters, two.references], ['b.png', true, undefined]);
});

test('draws one character by Role Ref, whatever stands in the second place', () => {
    const role = { ...values, refKind: 'roleref', refModel: 'anima-role-ref-kv-v2.0.safetensors', refImage2: { file: 'b.png' } };
    const graph = draw(referenceOf(role));
    assert.deepEqual([graph.reference.class_type, graph.reference.inputs.image, graph.reference.inputs.strength], ['AnimaRoleRefKVApply', ['reference_image', 0], 1]);
    assert.deepEqual([graph.reference_image.inputs.image, graph.reference_image_2, graph.references], ['a.png', undefined, undefined]);
    assert.deepEqual(graph.sampler.inputs.model, ['reference', 0]);
});

test('shrinks a reference as SnapRef would, and draws by the smaller copies', () => {
    assert.deepEqual(shrunkSize(832, 1216, 0.25), [416, 608]);
    assert.deepEqual(shrunkSize(320, 480, 1), [320, 480]);
    const snap = { ...values, refKind: 'snapref', refModel: 'snapref_v3.safetensors', refFiles: ['small.png'] };
    assert.equal(draw(referenceOf(snap)).reference.inputs.reference, 'small.png');
});
