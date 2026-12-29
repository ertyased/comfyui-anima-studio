"""The mix of two noises, and where the blocks of the weights go. Needs the Python of
ComfyUI, for torch."""

import importlib.util
import sys
import types
import unittest
from pathlib import Path

import torch


def load(name):
    spec = importlib.util.spec_from_file_location(f"anima_{name}", Path(__file__).parents[1] / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    # What the nodes take from ComfyUI is not needed here
    fakes = {each: types.ModuleType(each) for each in
             ("comfy", "comfy.sample", "comfy.samplers", "comfy.utils", "comfy.ops", "comfy.model_management",
              "comfy.model_patcher", "comfy.ldm", "comfy.ldm.anima", "comfy.ldm.anima.lllite", "latent_preview",
              "folder_paths", "comfy_extras", "comfy_extras.nodes_model_patch")}
    for each, fake in fakes.items():
        if "." in each:
            parent, _, child = each.rpartition(".")
            setattr(fakes[parent], child, fake)
    fakes["comfy_extras.nodes_model_patch"].AnimaLLLiteApply = None
    before = {each: sys.modules.get(each) for each in fakes}
    sys.modules.update(fakes)
    try:
        spec.loader.exec_module(module)
    finally:
        for each, was in before.items():
            if was is None:
                del sys.modules[each]
            else:
                sys.modules[each] = was
    return module


variation = load("variation")
lllite = load("lllite")


class MixTest(unittest.TestCase):
    def test_goes_from_one_noise_to_the_other_as_loud_as_they_are(self):
        generator = torch.Generator().manual_seed(1)
        a, b = (torch.randn(2, 16, 1, 32, 32, generator=generator) for _ in range(2))
        torch.testing.assert_close(variation.mix(a, b, 0.0), a)
        torch.testing.assert_close(variation.mix(a, b, 1.0), b)
        self.assertAlmostEqual(variation.mix(a, b, 0.5).std().item(), 1.0, delta=0.02)

    def test_the_same_noise_twice_stays_itself(self):
        a = torch.randn(1, 16, 8, 8)
        torch.testing.assert_close(variation.mix(a, a, 0.3), a)


class BlocksTest(unittest.TestCase):
    def test_moves_the_weights_to_where_their_blocks_went(self):
        state = {f"lllite_dit_blocks_{i}_self_attn_q_proj.up.weight": i for i in (0, 2, 27)}
        state["lllite_conditioning1.conv1.weight"] = "kept"
        self.assertEqual(lllite.moved(state, 28), state)
        self.assertEqual(sorted(lllite.moved(state, 40), key=str), sorted([
            "lllite_dit_blocks_0_self_attn_q_proj.up.weight", "lllite_dit_blocks_3_self_attn_q_proj.up.weight",
            "lllite_dit_blocks_39_self_attn_q_proj.up.weight", "lllite_conditioning1.conv1.weight"], key=str))

    def test_refuses_a_model_of_another_size(self):
        with self.assertRaisesRegex(ValueError, "this model has 52"):
            lllite.places(52)


if __name__ == "__main__":
    unittest.main()
