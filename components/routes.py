"""The requests of the page about the components."""

import functools
from pathlib import Path

import folder_paths
from aiohttp import web

from server import PromptServer

from ..loralib.catalog import Refused
from . import catalog, fetch
from .enhancers import enhancer_folders
from .taggers import tagger_folders

ROOT = "/anima-studio/components"
# Kinds of folders that ComfyUI knows nothing of
OWN = {"taggers": tagger_folders, "prompt_enhancers": enhancer_folders}
routes = PromptServer.instance.routes


def listing(folder):
    if folder in OWN:
        return list(OWN[folder]())
    try:
        return folder_paths.get_filename_list(folder)
    except KeyError:
        return []


def folders(folder):
    if folder in OWN:
        return [str(Path(folder_paths.models_dir) / folder)]
    try:
        return folder_paths.get_folder_paths(folder)
    except KeyError:
        return []


def route(method, path):
    def register(handler):
        @functools.wraps(handler)
        async def answered(request):
            try:
                asked = await request.json() if method == "post" else request.query
                result = await handler(asked)
            except Refused as error:
                return web.json_response({"error": error.code, "params": error.params}, status=400)
            except (KeyError, TypeError, ValueError):
                return web.json_response({"error": "server.badRequest"}, status=400)
            return web.json_response({} if result is None else result)

        getattr(routes, method)(ROOT + path)(answered)
        return handler
    return register


@route("get", "")
async def components(query):
    return {"items": catalog.overview(listing, folders), "jobs": list(fetch.jobs.values())}


@route("post", "/download")
async def download(asked):
    chosen = asked.get("folder")
    fetch.start(str(asked["id"]), folders, listing, chosen=None if chosen is None else int(chosen))


@route("post", "/cancel")
async def cancel(asked):
    fetch.cancel(str(asked["id"]))
