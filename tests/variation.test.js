import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GenerationPipeline } from '../web/pipelines/generation.js';
import { ScenePipeline } from '../web/pipelines/scene.js';

const run = { model: 'anima', loras: [], prompt: 'a', negative: 'b', seed: 5, steps: 20, cfg: 4, sampler: 'euler', scheduler: 'simple' };
const generation = (more) => new GenerationPipeline({ run: { ...run, ...more }, size: [832, 1216] }).graph;

test('draws a variation with the second seed, and without one as before', () => {
    assert.equal(generation().sampler.class_type, 'KSampler');
    assert.ok(!('variation_seed' in generation().sampler.inputs));
    const { class_type, inputs } = generation({ variation: { seed: 9, strength: 0.2 } }).sampler;
    assert.equal(class_type, 'AnimaStudioVariationSampler');
    assert.deepEqual([inputs.seed, inputs.variation_seed, inputs.variation_strength], [5, 9, 0.2]);
});

test('takes the scene weights through the node of the studio where there is one', () => {
    const scene = (own) => new ScenePipeline({ run, size: [832, 1216], map: 'map.png', regions: [], weights: 'w', own, strength: 0.65, end: 0.35 }).graph.control;
    assert.equal(scene(true).class_type, 'AnimaStudioLLLite');
    assert.equal(scene(true).inputs.weights, 'w');
    assert.equal(scene(false).class_type, 'AnimaLLLiteApply_sdscripts');
    assert.equal(scene(false).inputs.lllite_name, 'w');
});
