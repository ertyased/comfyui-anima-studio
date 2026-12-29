"""KSampler with variations: the noise of the seed is mixed with that of a second one, so
that the picture keeps its likeness and differs by as much as is asked for."""

import comfy.sample
import comfy.samplers
import comfy.utils
import latent_preview
import torch


def mix(noise, other, weight):
    """Between two noises along the sphere they lie on: the mix is as loud as either."""
    shape = (-1, *[1] * (noise.ndim - 1))
    unit = lambda x: x / x.flatten(1).norm(dim=1).view(shape)
    angle = torch.acos((unit(noise) * unit(other)).flatten(1).sum(1).clamp(-1, 1)).view(shape)
    mixed = (torch.sin((1 - weight) * angle) * noise + torch.sin(weight * angle) * other) / torch.sin(angle)
    # The same noise twice has no angle to go along
    return torch.where(torch.sin(angle) > 1e-4, mixed, noise)


class AnimaStudioVariationSampler:
    @classmethod
    def INPUT_TYPES(cls):
        seed = ("INT", {"default": 0, "min": 0, "max": 0xffffffffffffffff})
        return {"required": {
            "model": ("MODEL",),
            "positive": ("CONDITIONING",),
            "negative": ("CONDITIONING",),
            "latent_image": ("LATENT",),
            "seed": seed,
            "variation_seed": seed,
            "variation_strength": ("FLOAT", {"default": 0.1, "min": 0.0, "max": 1.0, "step": 0.01}),
            "steps": ("INT", {"default": 20, "min": 1, "max": 10000}),
            "cfg": ("FLOAT", {"default": 4.0, "min": 0.0, "max": 100.0, "step": 0.1}),
            "sampler_name": (comfy.samplers.KSampler.SAMPLERS,),
            "scheduler": (comfy.samplers.KSampler.SCHEDULERS,),
            "denoise": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.01}),
        }}

    RETURN_TYPES = ("LATENT",)
    FUNCTION = "sample"
    CATEGORY = "Anima Studio"

    def sample(self, model, positive, negative, latent_image, seed, variation_seed, variation_strength,
               steps, cfg, sampler_name, scheduler, denoise):
        latent = latent_image
        image = comfy.sample.fix_empty_latent_channels(model, latent["samples"], latent.get("downscale_ratio_spacial"),
                                                       latent.get("downscale_ratio_temporal"))
        noise = mix(comfy.sample.prepare_noise(image, seed, latent.get("batch_index")),
                    comfy.sample.prepare_noise(image, variation_seed, latent.get("batch_index")), variation_strength)
        samples = comfy.sample.sample(model, noise, steps, cfg, sampler_name, scheduler, positive, negative, image,
                                      denoise=denoise, noise_mask=latent.get("noise_mask"),
                                      callback=latent_preview.prepare_callback(model, steps),
                                      disable_pbar=not comfy.utils.PROGRESS_BAR_ENABLED, seed=seed)
        out = latent.copy()
        out.pop("downscale_ratio_spacial", None)
        out.pop("downscale_ratio_temporal", None)
        out["samples"] = samples
        return (out,)


NODE_CLASS_MAPPINGS = {"AnimaStudioVariationSampler": AnimaStudioVariationSampler}
NODE_DISPLAY_NAME_MAPPINGS = {"AnimaStudioVariationSampler": "Anima Studio KSampler with variations"}
