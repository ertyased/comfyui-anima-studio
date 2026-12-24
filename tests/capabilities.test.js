import assert from 'node:assert/strict';
import { test } from 'node:test';

import { discover } from '../web/comfy/capabilities.js';

// A ComfyUI that knows the given nodes and offers these files to them
const comfy = (lists) => ({
    options: async (nodeClass, input) => {
        if (['UNETLoader', 'LoraLoaderModelOnly', 'KSampler'].includes(nodeClass)) return [];
        const found = lists[`${nodeClass}.${input}`];
        if (!found) throw new Error(`no ${nodeClass}`);
        return found;
    },
});
const FILE = 'anima_regional_4335.safetensors';
const seen = async (lists) => {
    const { hasLllite, regionalOnDisk, regionalElsewhere } = await discover(comfy(lists));
    return { hasLllite, regionalOnDisk, regionalElsewhere };
};

test('does not say that weights are missing because their nodes are', async () => {
    assert.deepEqual(await seen({ 'ControlNetLoader.control_net_name': [FILE] }),
        { hasLllite: false, regionalOnDisk: true, regionalElsewhere: false });
});

test('tells that the weights lie where the LLLite nodes do not look', async () => {
    assert.deepEqual(await seen({ 'AnimaLLLiteApply_sdscripts.lllite_name': [], 'ModelPatchLoader.name': [FILE] }),
        { hasLllite: true, regionalOnDisk: false, regionalElsewhere: true });
});
