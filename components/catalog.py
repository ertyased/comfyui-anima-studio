"""What the studio takes from the folders of models: the list, and what of it is there.

Only files of the list can be asked for, so the page never sends an address.
"""

import re
from dataclasses import asdict, dataclass

HUB = "https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files"
LLLITE = "https://huggingface.co/kohya-ss/Anima-LLLite/resolve/main"
TAGGER = "https://huggingface.co/SmilingWolf/wd-eva02-large-tagger-v3/resolve/main"
TIPO = "https://huggingface.co/KBlueLeaf/TIPO-200M-ft2/resolve/main"


@dataclass(frozen=True)
class Component:
    id: str
    # The folder of ComfyUI it belongs in, by the name folder_paths knows
    folder: str
    file: str
    url: str
    size: int
    # Without a required one nothing can be generated
    required: bool
    # What the page says of it: "model", "encoder", "detector" and so on
    role: str
    # Another file whose name matches is as good: whoever has some Anima model needs no more
    like: str = ""
    # The terms it comes under, where they are worth a word
    licence: str = ""
    # (name, address, size) of each file of one that is a folder; `file` is then its name
    parts: tuple = ()


CATALOG = (
    Component("model", "diffusion_models", "anima-aesthetic-v1.1.safetensors",
              f"{HUB}/diffusion_models/anima-aesthetic-v1.1.safetensors", 4182230656, True, "model", like="anima",
              licence="non-commercial"),
    Component("encoder", "text_encoders", "qwen_3_06b_base.safetensors",
              f"{HUB}/text_encoders/qwen_3_06b_base.safetensors", 1192135096, True, "encoder"),
    Component("vae", "vae", "qwen_image_vae.safetensors",
              f"{HUB}/vae/qwen_image_vae.safetensors", 253806246, True, "vae"),
    Component("turbo", "diffusion_models", "anima-turbo-v1.2.safetensors",
              f"{HUB}/diffusion_models/anima-turbo-v1.2.safetensors", 4182230656, False, "turbo", like="turbo",
              licence="non-commercial"),
    # One feature each
    Component("detector", "checkpoints", "sam3.1_multiplex_fp16.safetensors",
              "https://huggingface.co/Comfy-Org/sam3.1/resolve/main/checkpoints/sam3.1_multiplex_fp16.safetensors",
              1745546848, False, "detector", like="sam3", licence="SAM License"),
    Component("control", "controlnet", "anima-lllite-any-test-like-v2.safetensors",
              f"{LLLITE}/anima-lllite-any-test-like-v2.safetensors", 16403008, False, "control",
              like=r"anima[-_]?lllite(?!.*(inpaint|regional))", licence="non-commercial"),
    Component("inpaint", "controlnet", "anima-lllite-inpainting-v2.safetensors",
              f"{LLLITE}/anima-lllite-inpainting-v2.safetensors", 65772872, False, "inpaint",
              like=r"anima.*inpaint", licence="non-commercial"),
    # The one the scene tab was tried with; its terms are those of Anima and of its data
    Component("scene", "controlnet", "anima_regional_4335.safetensors",
              "https://huggingface.co/toyxyz/Anima_ControlNet-LLLite/resolve/main/anima_regional_4335.safetensors",
              51133584, False, "scene", like=r"anima.*regional", licence="non-commercial"),
    Component("upscale", "upscale_models", "RealESRGAN_x4plus_anime_6B.pth",
              "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth",
              17938799, False, "upscale", like=".", licence="BSD-3-Clause"),
    Component("tagger", "taggers", "wd-eva02-large-tagger-v3", "", 1260744467, False, "tagger", like=".",
              licence="Apache-2.0",
              parts=(("selected_tags.csv", f"{TAGGER}/selected_tags.csv", 308468),
                     ("model.onnx", f"{TAGGER}/model.onnx", 1260435999))),
    # The three that can enlarge a prompt; the second also describes pictures
    Component("tipo", "prompt_enhancers", "TIPO-200M-ft2", "", 810756769, False, "tipo", like=".",
              licence="Kohaku License 1.0",
              parts=(("added_tokens.json", f"{TIPO}/added_tokens.json", 372),
                     ("config.json", f"{TIPO}/config.json", 741),
                     ("generation_config.json", f"{TIPO}/generation_config.json", 154),
                     ("special_tokens_map.json", f"{TIPO}/special_tokens_map.json", 892),
                     ("tokenizer_config.json", f"{TIPO}/tokenizer_config.json", 3719),
                     ("tokenizer.model", f"{TIPO}/tokenizer.model", 499723),
                     ("model.safetensors", f"{TIPO}/model.safetensors", 810251168))),
    Component("describer", "text_encoders", "qwen3vl_4b_fp8_scaled.safetensors",
              "https://huggingface.co/Comfy-Org/Qwen3-VL/resolve/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors",
              5242467968, False, "describer", like=r"qwen3vl_4b|qwen3\.5", licence="Apache-2.0"),
    Component("gemma", "text_encoders", "gemma4_e4b_it_fp8_scaled.safetensors",
              "https://huggingface.co/Comfy-Org/gemma-4/resolve/main/text_encoders/gemma4_e4b_it_fp8_scaled.safetensors",
              9057782194, False, "gemma", like=r"gemma4_e4b", licence="Apache-2.0"),
    # The weights of the character references; the nodes of each are installed by hand
    Component("refAdapter", "loras", "anima_ref_adapter_v2_r64.safetensors",
              "https://huggingface.co/ElectronGirl/anima-ref-adapter/resolve/main/anima_ref_adapter_v2_r64.safetensors",
              183605032, False, "refAdapter", like="anima_ref_adapter", licence="non-commercial"),
    Component("refSnap", "loras", "snapref_v3.safetensors",
              "https://huggingface.co/0ppxnhximxr/snapref-v3/resolve/main/snapref_v3.safetensors",
              763737160, False, "refSnap", like="snapref_v3", licence="non-commercial"),
    # Version 2.0: its author recommends it for a reference without a pose picture
    Component("refRole", "loras", "anima-role-ref-kv-v2.0.safetensors",
              "https://huggingface.co/AnticPan/Anima-Role-Ref-KV/resolve/main/comfy/anima-role-ref-kv-v2.0.safetensors",
              264305080, False, "refRole", like="anima-role-ref-kv-v2", licence="non-commercial"),
    # ComfyUI looks for it by this name when a preview through a decoder is asked of it
    Component("preview", "vae_approx", "lighttaew2_1.safetensors",
              "https://huggingface.co/lightx2v/Autoencoders/resolve/main/lighttaew2_1.safetensors",
              45274004, False, "preview", licence="Apache-2.0"),
    Component("depth", "geometry_estimation", "depth_anything_3_mono_large.safetensors",
              "https://huggingface.co/Comfy-Org/Depth-Anything-3/resolve/main/geometry_estimation/"
              "depth_anything_3_mono_large.safetensors",
              1336748056, False, "depth", like="depth_anything_3", licence="Apache-2.0"),
)


def by_id(component_id):
    return next((each for each in CATALOG if each.id == component_id), None)


def basename(name):
    return str(name).replace("\\", "/").rsplit("/", 1)[-1]


def has_file(component, listing):
    """Whether ComfyUI lists this very file, in whatever subfolder; `listing(folder)` gives its names."""
    return any(basename(name) == component.file for name in listing(component.folder))


def is_present(component, listing):
    """Whether the studio has what it needs of this kind: the file, or one like it."""
    names = [basename(name) for name in listing(component.folder)]
    return component.file in names or bool(component.like and any(re.search(component.like, name, re.I) for name in names))


def overview(listing, folders):
    """Every component as the page sees it, with whether it is already in place and, where
    ComfyUI reads its kind from several folders, which those are."""
    return [{**asdict(each), "url": None, "parts": None, "present": is_present(each, listing),
             "folders": paths if len(paths := folders(each.folder)) > 1 else []} for each in CATALOG]
