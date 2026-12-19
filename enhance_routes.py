"""The requests of the page about the prompt enhancer."""

import asyncio

import torch
from aiohttp import web

from server import PromptServer

from . import enhance
from .components.enhancers import enhancer_folders

ROOT = "/anima-studio/enhance"
routes = PromptServer.instance.routes
# One at a time: there is one model
turn = None


def refused(code, **params):
    return web.json_response({"error": code, "params": params}, status=400)


def written(folder, idea, length, sentences, seed, rating, about):
    import comfy.model_management

    device = comfy.model_management.get_torch_device()
    try:
        return enhance.run(folder, idea, length, sentences, seed, rating, about, device)
    except torch.cuda.OutOfMemoryError:
        # A picture being drawn may have taken the whole card
        return enhance.run(folder, idea, length, sentences, seed, rating, about, torch.device("cpu"))


@routes.get(ROOT)
async def models(request):
    return web.json_response({"models": list(enhancer_folders())})


@routes.post(ROOT)
async def write(request):
    global turn
    try:
        asked = await request.json()
        model, idea, length = str(asked["model"]), str(asked["idea"])[:4000], str(asked["length"])
        sentences, seed, rating = bool(asked["sentences"]), int(asked["seed"]), str(asked["rating"])
        about = {key: str(asked.get(key, "")) for key in ("quality", "artist", "characters", "copyrights")}
    except (KeyError, TypeError, ValueError, OverflowError):
        # An infinite number (1e999) is read from the JSON, and cannot be made a seed
        return refused("server.badRequest")
    folder = enhancer_folders().get(model)
    if folder is None or length not in ("short", "long") or rating not in enhance.RATINGS or not 0 <= seed < 2**63:
        return refused("server.badRequest")
    turn = turn or asyncio.Lock()
    try:
        async with turn:
            return web.json_response(await asyncio.to_thread(written, str(folder), idea, length, sentences, seed, rating, about))
    except Exception as error:  # a broken file of a model can fail in many ways
        return refused("server.failed", problem=str(error) or type(error).__name__)
