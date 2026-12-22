"""The components: a made-up hub and made-up folders.

    <ComfyUI>/.venv/Scripts/python -m unittest discover -s tests
"""

import asyncio
import dataclasses
import importlib
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

# What ComfyUI gives the package, shared with the other tests when they came first
folder_paths = sys.modules.setdefault("folder_paths", types.ModuleType("folder_paths"))
server = sys.modules.setdefault("server", types.ModuleType("server"))
if not hasattr(server, "PromptServer"):
    server.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(routes=web.RouteTableDef()))
studio = sys.modules.setdefault("studio", types.ModuleType("studio"))
studio.__path__ = [str(Path(__file__).parent.parent)]

catalog = importlib.import_module("studio.components.catalog")
fetch = importlib.import_module("studio.components.fetch")
routes = importlib.import_module("studio.components.routes")

BODY = b"x" * 3000


class Hub:
    """Serves one file for each address of the list, or what the test says it should."""

    def __init__(self, status=200, content_type="application/octet-stream", body=BODY):
        self.status, self.content_type, self.body = status, content_type, body
        self.asked, self.drop, self.ranges = [], False, True
        app = web.Application()
        app.router.add_get("/{tail:.*}", self.answer)
        self.server = TestServer(app)

    async def answer(self, request):
        self.asked.append(request.headers.get("Range"))
        if self.drop and len(self.asked) == 1:
            # The connection breaks half way through the file
            response = web.StreamResponse(headers={"Content-Length": str(len(self.body))})
            await response.prepare(request)
            await response.write(self.body[: len(self.body) // 2])
            request.transport.close()
            return response
        start = int(request.headers["Range"].split("=")[1].rstrip("-")) if request.headers.get("Range") else 0
        if start and self.ranges:
            return web.Response(status=206, body=self.body[start:], content_type=self.content_type)
        return web.Response(status=self.status, body=self.body, content_type=self.content_type)


class ComponentsTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.hub = Hub()
        await self.hub.server.start_server()
        self.component = dataclasses.replace(
            catalog.CATALOG[2], url=str(self.hub.server.make_url("/vae.safetensors")), size=len(BODY))
        self.original = catalog.CATALOG
        catalog.CATALOG = (self.component,)
        fetch.jobs.clear()
        fetch.tasks.clear()
        fetch.turn = None
        self.present = []
        self.cancelled = []

    async def asyncTearDown(self):
        catalog.CATALOG = self.original
        await self.hub.server.close()
        self.temp.cleanup()

    def folders(self, folder):
        return [str(self.root / folder)]

    def listing(self, folder):
        return self.present

    async def run_now(self):
        """Starts a download whose pauses between tries are short."""
        fetch.start("vae", self.folders, self.listing)
        await self.finish()

    async def finish(self):
        tasks = list(fetch.tasks.values())
        await asyncio.gather(*tasks, *self.cancelled, return_exceptions=True)

    def test_the_list_says_what_is_in_place(self):
        self.assertFalse(catalog.overview(self.listing, lambda kind: [])[0]["present"])
        self.present = ["sub\\qwen_image_vae.safetensors"]
        self.assertTrue(catalog.overview(self.listing, lambda kind: [])[0]["present"])
        self.assertIsNone(catalog.overview(self.listing, lambda kind: [])[0]["url"])

    def test_a_chosen_folder_is_taken_by_its_place_in_the_list(self):
        vae = catalog.by_id("vae")
        folders = lambda kind: ["/a/vae", "/b/more"]
        self.assertEqual(fetch.target_of(vae, folders, 1), Path("/b/more") / vae.file)
        self.assertEqual(fetch.target_of(vae, folders), Path("/a/vae") / vae.file)
        for wrong in (2, -1):
            with self.assertRaises(catalog_refused()):
                fetch.target_of(vae, folders, wrong)

    def test_another_file_of_the_kind_is_as_good(self):
        model = dataclasses.replace(catalog.CATALOG[0], like="anima")
        self.assertFalse(catalog.is_present(model, lambda folder: ["other.safetensors"]))
        self.assertTrue(catalog.is_present(model, lambda folder: ["sub\\waiANIMA_v10Base10.safetensors"]))
        plain = dataclasses.replace(model, like="")
        self.assertFalse(catalog.is_present(plain, lambda folder: ["waiANIMA_v10Base10.safetensors"]))

    def test_prefers_the_folder_named_after_the_kind(self):
        model = dataclasses.replace(catalog.CATALOG[0], folder="diffusion_models")
        both = lambda folder: [str(self.root / "unet"), str(self.root / folder)]
        self.assertEqual(fetch.target_of(model, both).parent.name, "diffusion_models")
        self.assertEqual(fetch.target_of(model, lambda folder: [str(self.root / "unet")]).parent.name, "unet")

    async def test_downloads_a_file_into_the_folder(self):
        fetch.start("vae", self.folders, self.listing)
        await self.finish()
        self.assertEqual(fetch.jobs["vae"]["state"], "done")
        target = self.root / "vae" / "qwen_image_vae.safetensors"
        self.assertEqual(target.read_bytes(), BODY)
        self.assertFalse(target.with_name(target.name + ".part").exists())

    async def test_a_file_of_the_wrong_size_is_not_kept(self):
        self.hub.body = b"short"
        fetch.start("vae", self.folders, self.listing)
        await self.finish()
        self.assertEqual((fetch.jobs["vae"]["state"], fetch.jobs["vae"]["error"]), ("error", "server.badSize"))
        self.assertEqual(list((self.root / "vae").iterdir()), [])

    async def test_a_page_instead_of_a_file_is_refused(self):
        self.hub.content_type = "text/html"
        fetch.start("vae", self.folders, self.listing)
        await self.finish()
        self.assertEqual(fetch.jobs["vae"]["error"], "server.pageInstead")

    async def test_a_server_error_is_told(self):
        self.hub.status = 404
        fetch.start("vae", self.folders, self.listing)
        await self.finish()
        self.assertEqual((fetch.jobs["vae"]["error"], fetch.jobs["vae"]["errorParams"]), ("server.hubStatus", {"status": "404"}))

    async def test_refuses_what_is_not_on_the_list_or_already_there(self):
        with self.assertRaises(catalog_refused()) as raised:
            fetch.start("anything", self.folders, self.listing)
        self.assertEqual(raised.exception.code, "server.noSuchComponent")
        self.present = ["qwen_image_vae.safetensors"]
        with self.assertRaises(catalog_refused()) as raised:
            fetch.start("vae", self.folders, self.listing)
        self.assertEqual(raised.exception.code, "server.fileExists")

    async def test_does_not_start_one_twice(self):
        fetch.start("vae", self.folders, self.listing)
        with self.assertRaises(catalog_refused()) as raised:
            fetch.start("vae", self.folders, self.listing)
        self.assertEqual(raised.exception.code, "server.alreadyLoading")
        await self.finish()

    async def test_goes_on_from_where_a_broken_connection_stopped(self):
        self.hub.drop = True
        with mock.patch.object(fetch, "PAUSE", 0):
            await self.run_now()
        self.assertEqual(fetch.jobs["vae"]["state"], "done")
        self.assertEqual((self.root / "vae" / "qwen_image_vae.safetensors").read_bytes(), BODY)
        self.assertEqual(self.hub.asked, [None, f"bytes={len(BODY) // 2}-"])

    async def test_takes_the_file_from_its_start_if_the_server_ignores_ranges(self):
        self.hub.drop, self.hub.ranges = True, False
        with mock.patch.object(fetch, "PAUSE", 0):
            await self.run_now()
        self.assertEqual(fetch.jobs["vae"]["state"], "done")
        self.assertEqual((self.root / "vae" / "qwen_image_vae.safetensors").read_bytes(), BODY)

    async def test_gives_up_after_the_tries_and_tells_why(self):
        self.hub.drop = True
        with mock.patch.object(fetch, "PAUSE", 0), mock.patch.object(fetch, "TRIES", 1):
            await self.run_now()
        self.assertEqual((fetch.jobs["vae"]["state"], fetch.jobs["vae"]["error"]), ("error", "server.failed"))

    async def test_a_download_may_be_cancelled(self):
        fetch.start("vae", self.folders, self.listing)
        self.cancelled.append(fetch.tasks["vae"])
        fetch.cancel("vae")
        await self.finish()
        self.assertEqual(fetch.jobs["vae"]["state"], "cancelled")
        self.assertFalse((self.root / "vae" / "qwen_image_vae.safetensors").exists())

    async def test_downloads_the_files_of_a_folder(self):
        parts = tuple((name, str(self.hub.server.make_url("/" + name)), len(BODY)) for name in ("tags.csv", "model.onnx"))
        folder = dataclasses.replace(self.component, file="tagger", parts=parts, size=2 * len(BODY))
        catalog.CATALOG = (folder,)
        await self.run_now()
        written = self.root / "vae" / "tagger"
        self.assertEqual(sorted(path.name for path in written.iterdir()), ["model.onnx", "tags.csv"])
        self.assertEqual((fetch.jobs["vae"]["state"], fetch.jobs["vae"]["done"]), ("done", 2 * len(BODY)))
        # What is finished already is not asked for again
        (written / "model.onnx").unlink()
        asked = len(self.hub.asked)
        await self.run_now()
        self.assertEqual(len(self.hub.asked), asked + 1)

    def test_weights_of_a_kind_stand_in_for_each_other(self):
        control = next(each for each in self.original if each.id == "control")
        self.assertTrue(catalog.is_present(control, lambda folder: ["anima-lllite-lineart-1.safetensors"]))
        self.assertFalse(catalog.is_present(control, lambda folder: ["anima-lllite-inpainting-v2.safetensors"]))

    async def test_answers_the_page(self):
        app = web.Application()
        app.add_routes(routes.routes)
        with mock.patch.object(folder_paths, "get_filename_list", self.listing, create=True), \
                mock.patch.object(folder_paths, "get_folder_paths", self.folders, create=True):
            await self.through(app)

    async def through(self, app):
        async with TestClient(TestServer(app)) as client:
            answer = await (await client.get("/anima-studio/components")).json()
            self.assertEqual([item["id"] for item in answer["items"]], ["vae"])
            self.assertTrue((await client.post("/anima-studio/components/download", json={"id": "vae"})).ok)
            await self.finish()
            refused = await client.post("/anima-studio/components/download", json={"id": "nope"})
            self.assertEqual((refused.status, (await refused.json())["error"]), (400, "server.noSuchComponent"))
            self.assertEqual((await (await client.get("/anima-studio/components")).json())["jobs"][0]["state"], "done")


def catalog_refused():
    return importlib.import_module("studio.loralib.catalog").Refused


if __name__ == "__main__":
    unittest.main()
