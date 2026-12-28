"""The requests of the page about LoRAs."""

import asyncio
import functools

from aiohttp import web

from server import PromptServer

from . import catalog, civitai, downloads, files
from .catalog import Refused

ROOT = "/anima-studio/loras"
routes = PromptServer.instance.routes


def route(method, path):
    """A route answering in JSON; a refusal is told to the page in words."""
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
            except OSError as error:
                return web.json_response({"error": "server.failed", "params": {"problem": str(error.strerror or error)}}, status=400)
            return web.json_response({} if result is None else result)

        getattr(routes, method)(ROOT + path)(answered)
        return handler
    return register


@route("get", "")
async def lora_list(query):
    return {"items": await asyncio.to_thread(catalog.listing)}


@routes.get(ROOT + "/preview")
async def lora_preview(request):
    found = await asyncio.to_thread(catalog.preview_path, request.query.get("name", ""))
    if not found:
        raise web.HTTPNotFound()
    return web.FileResponse(found, headers={"Cache-Control": "max-age=86400"})


@route("get", "/card")
async def lora_card(query):
    return await asyncio.to_thread(catalog.card, query["name"])


@route("post", "/save")
async def lora_save(body):
    return await asyncio.to_thread(catalog.save, body["file"], body["changes"])


@route("post", "/set-preview")
async def lora_set_preview(body):
    path = catalog.required(body["file"])
    content = await asyncio.to_thread(catalog.picture_bytes, body.get("data"), body.get("picture"))
    await asyncio.to_thread(catalog.put_preview, path, content)


@route("post", "/fetch")
async def lora_fetch(body):
    await civitai.fetch(body["file"])
    return await asyncio.to_thread(catalog.card, body["file"])


@route("post", "/updates")
async def lora_updates(body):
    return await civitai.updates()


@route("get", "/key")
async def lora_key(query):
    return {"set": bool(civitai.key())}


@route("post", "/key")
async def lora_set_key(body):
    civitai.set_key(str(body["key"]))
    return {"set": bool(civitai.key())}


@route("get", "/folders")
async def lora_folders(query):
    return {"roots": await asyncio.to_thread(files.folders)}


@route("post", "/make-folder")
async def lora_make_folder(body):
    return await asyncio.to_thread(files.make_folder, body["root"], body.get("parent", ""), body["name"])


@route("post", "/drop-folder")
async def lora_drop_folder(body):
    await asyncio.to_thread(files.drop_folder, body["folder"])


@route("post", "/resolve")
async def lora_resolve(body):
    return await downloads.resolve(body["url"])


@route("post", "/download")
async def lora_download(body):
    return {"id": await downloads.start(body["version"], body["root"], body.get("folder", ""))}


@route("get", "/downloads")
async def lora_downloads(query):
    return {"jobs": downloads.state()}


@route("post", "/cancel")
async def lora_cancel(body):
    downloads.cancel(body["id"])


@route("post", "/rename")
async def lora_rename(body):
    return await asyncio.to_thread(files.rename, body["file"], body["name"])


@route("post", "/move")
async def lora_move(body):
    return await asyncio.to_thread(files.move, body["file"], body.get("root"), body.get("folder", ""))


@route("post", "/delete")
async def lora_delete(body):
    await asyncio.to_thread(files.delete, body["file"])


@route("get", "/trash")
async def lora_trash(query):
    return {"items": await asyncio.to_thread(files.trashed)}


@route("post", "/restore")
async def lora_restore(body):
    await asyncio.to_thread(files.restore, body["root"], body["id"])


@route("post", "/duplicates")
async def lora_duplicates(body):
    return {"groups": await asyncio.to_thread(files.duplicates)}
