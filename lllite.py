"""LLLite weights on an Anima with more blocks than they were trained on. ComfyUI's own
LLLite applies each part of the weights to the block of its number; the numbers are moved
to where those blocks went."""

import re

import comfy.ldm.anima.lllite
import comfy.model_management
import comfy.model_patcher
import comfy.ops
import comfy.utils
import folder_paths
from comfy_extras.nodes_model_patch import AnimaLLLiteApply

TRAINED = 28
# Anima 2.9B: these of its 40 blocks were put between the 28 of Anima
ADDED = (2, 5, 8, 11, 14, 17, 21, 24, 27, 30, 33, 36)


def places(blocks):
    """Where each of the blocks the weights know stands in a model of `blocks` blocks."""
    if blocks == TRAINED:
        return list(range(TRAINED))
    if blocks == TRAINED + len(ADDED):
        return [index for index in range(blocks) if index not in ADDED]
    raise ValueError(f"Anima Studio: these weights fit an Anima of {TRAINED} or {TRAINED + len(ADDED)} blocks, "
                     f"this model has {blocks}")


def moved(state, blocks):
    where = places(blocks)
    return {re.sub(r"^lllite_dit_blocks_(\d+)", lambda found: f"lllite_dit_blocks_{where[int(found[1])]}", key): value
            for key, value in state.items()}


class AnimaStudioLLLite:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "weights": (folder_paths.get_filename_list("controlnet"),),
            "image": ("IMAGE",),
            "strength": ("FLOAT", {"default": 1.0, "min": -10.0, "max": 10.0, "step": 0.01}),
            "start_percent": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 1.0, "step": 0.001}),
            "end_percent": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.001}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "apply"
    CATEGORY = "Anima Studio"

    def apply(self, model, weights, image, strength, start_percent, end_percent):
        state, metadata = comfy.utils.load_torch_file(folder_paths.get_full_path_or_raise("controlnet", weights),
                                                      safe_load=True, return_metadata=True)
        state = moved(state, len(model.get_model_object("diffusion_model").blocks))
        offload = comfy.model_management.unet_offload_device()
        lllite = comfy.ldm.anima.lllite.AnimaLLLite(state, metadata, device=offload,
                                                   dtype=comfy.utils.weight_dtype(state), operations=comfy.ops.manual_cast)
        patcher = comfy.model_patcher.CoreModelPatcher(lllite, load_device=comfy.model_management.get_torch_device(),
                                                       offload_device=offload)
        lllite.load_state_dict(state, assign=patcher.is_dynamic())
        return AnimaLLLiteApply().apply_patch(model, patcher, image, strength, start_percent, end_percent)


NODE_CLASS_MAPPINGS = {"AnimaStudioLLLite": AnimaStudioLLLite}
NODE_DISPLAY_NAME_MAPPINGS = {"AnimaStudioLLLite": "Anima Studio LLLite"}
