"""The server side of the LoRAs: made-up folders and a made-up Civitai.

Needs the Python of ComfyUI, for aiohttp and Pillow:

    <ComfyUI>/.venv/Scripts/python -m unittest discover -s tests
"""

import base64
import hashlib
import importlib
import io
import json
import shutil
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

# What ComfyUI gives the package, as little of it as is needed
# (shared with the other tests of this folder, which may have come first)
folder_paths = sys.modules.setdefault("folder_paths", types.ModuleType("folder_paths"))
server = sys.modules.setdefault("server", types.ModuleType("server"))
if not hasattr(server, "PromptServer"):
    server.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(routes=web.RouteTableDef()))
studio = sys.modules.setdefault("studio", types.ModuleType("studio"))
studio.__path__ = [str(Path(__file__).parent.parent)]

routes = importlib.import_module("studio.loralib.routes")
catalog, civitai, downloads, files, sidecar = (
    importlib.import_module(f"studio.loralib.{name}") for name in ("catalog", "civitai", "downloads", "files", "sidecar"))


def picture(size=(900, 1200)):
    buffer = io.BytesIO()
    Image.new("RGB", size, "teal").save(buffer, "PNG")
    return buffer.getvalue()


class Folders(unittest.TestCase):
    """Two LoRA folders, a user folder and an output folder, all temporary."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.root, self.other = self.home / "loras", self.home / "more"
        for each in (self.root, self.other, self.home / "user", self.home / "output"):
            each.mkdir()
        roots = [self.root, self.other]

        def listed(kind):
            return sorted({str(path.relative_to(root)) for root in roots for path in root.rglob("*.safetensors")})

        folder_paths.get_folder_paths = lambda kind: [str(root) for root in roots]
        folder_paths.get_filename_list = listed
        folder_paths.get_full_path = lambda kind, file: next((str(root / file) for root in roots if (root / file).is_file()), None)
        folder_paths.get_user_directory = lambda: str(self.home / "user")
        folder_paths.get_output_directory = lambda: str(self.home / "output")
        catalog.read_before.clear()
        catalog._list_cache = None
        catalog._list_cache_at = 0.0
        catalog._preview_cache.clear()
        catalog._path_cache.clear()
        downloads.jobs.clear()
        downloads.turn = None

    def add(self, name, metadata=None, previews=(), content=b"x", root=None):
        path = (root or self.root) / f"{name}.safetensors"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        if metadata is not None:
            text = metadata if isinstance(metadata, str) else json.dumps(metadata)
            sidecar.metadata_file(path).write_text(text, encoding="utf-8")
        for ending in previews:
            sidecar.beside(path, ending).write_bytes(b"p")
        return str(path.relative_to(root or self.root))

    def names(self):
        return [item["name"] for item in catalog.listing()]


class Catalogue(Folders):
    def test_reads_what_is_written_beside_a_lora(self):
        self.add("anima/ink", {
            "model_name": "Ink wash", "base_model": "Anima", "tags": ["style"], "favorite": True,
            "usage_tips": '{"strength": 0.7}', "preview_nsfw_level": 8, "civitai": {"id": 5, "trainedWords": ["inkwash"]},
        }, previews=[".jpeg"])
        [item] = catalog.listing()
        self.assertEqual(
            [item[key] for key in ("name", "folder", "title", "base", "tags", "words", "strength", "clipStrength", "favorite", "nsfwLevel", "known")],
            ["anima/ink", "anima", "Ink wash", "Anima", ["style"], ["inkwash"], 0.7, 0.7, True, 8, True])
        self.assertTrue(item["preview"].startswith("/anima-studio/loras/preview?name="))
        self.assertTrue(item["preview"].endswith("&as=.jpeg"))

    def test_takes_the_base_model_from_the_folder_when_nothing_is_written(self):
        self.add("Anima/plain")
        self.add("Old - Anima/unknown", {"base_model": "Unknown"})
        self.add("Illustrious/anima/nearest")
        self.add("Anima/written", {"base_model": "Pony"})
        self.add("animals/cat")
        bases = {item["name"]: item["base"] for item in catalog.listing()}
        self.assertEqual(bases, {"Anima/plain": "Anima", "Old - Anima/unknown": "Anima", "Illustrious/anima/nearest": "Anima",
                                 "Anima/written": "Pony", "animals/cat": ""})

    def test_lists_a_lora_with_nothing_or_nonsense_beside_it(self):
        self.add("bare")
        self.add("broken", "{not json")
        self.add("odd", {"usage_tips": "[1]", "preview_nsfw_level": "?"})
        for item in catalog.listing():
            self.assertEqual((item["title"], item["strength"], item["preview"], item["nsfwLevel"], item["base"]),
                             (item["name"], 1.0, "", 0, ""))

    def test_takes_a_preview_only_from_beside_the_lora(self):
        outside = self.home / "outside.png"
        outside.write_bytes(b"p")
        file = self.add("sub/a", {"preview_url": outside.as_posix()}, previews=[".preview.webp"])
        path = catalog.located(file)
        self.assertEqual(sidecar.preview(path), sidecar.beside(path, ".preview.webp"))
        self.assertIsNone(catalog.located("../outside.png"))

    def test_shows_a_card_with_the_description_as_text(self):
        file = self.add("a", {"civitai": {"modelId": 3, "id": 4, "creator": {"username": "who"},
                                          "images": [{"url": "https://x/1.jpeg", "nsfwLevel": 2, "meta": {"prompt": "red fox", "seed": 9}}]},
                              "modelDescription": "<p>One &amp; <b>two</b></p><script>bad()</script><p>three</p>"})
        card = catalog.card(file)
        self.assertEqual(card["description"], "One & two\nbad()three")
        self.assertEqual(card["link"], "https://civitai.com/models/3?modelVersionId=4")
        self.assertEqual((card["creator"], card["examples"][0]["prompt"], card["examples"][0]["seed"]), ("who", "red fox", 9))

    def test_saves_changes_and_keeps_what_it_does_not_know(self):
        file = self.add("a.v2", {"model_name": "Old", "sha256": "abc", "strange": [1], "civitai": {"id": 1, "name": "v1"}})
        card = catalog.save(file, {"title": "New", "words": ["one", " "], "strength": 0.6, "notes": "mine", "favorite": True})
        self.assertEqual((card["title"], card["words"], card["strength"], card["notes"], card["favorite"]), ("New", ["one"], 0.6, "mine", True))
        data = sidecar.read(catalog.located(file))
        self.assertEqual((data["strange"], data["sha256"], data["civitai"]["name"]), ([1], "abc", "v1"))
        self.assertEqual(catalog.save(file, {"strength": None})["strength"], 1.0)

    def test_keeps_from_civitai_only_what_was_not_changed_by_hand(self):
        file = self.add("a", {"model_name": "Ink", "base_model": "Anima", "tags": ["style"], "civitai": {"trainedWords": ["ink"]}})
        # The card sends every field, the unchanged ones too
        catalog.save(file, {"title": "Mine", "base": "Anima", "tags": ["style"], "words": ["own word"]})
        data = sidecar.read(catalog.located(file))
        version = {"id": 2, "modelId": 1, "baseModel": "Pony", "trainedWords": ["theirs"]}
        civitai.record(data, version, {"name": "Theirs", "tags": ["character"], "type": "LORA"})
        self.assertEqual((data["model_name"], data["base_model"], data["tags"], data["civitai"]["trainedWords"]),
                         ("Mine", "Pony", ["character"], ["own word"]))
        sidecar.write(catalog.located(file), data)
        catalog.save(file, {"title": "", "words": []})
        self.assertEqual(sidecar.read(catalog.located(file))["anima_edited"], [])

    def test_makes_metadata_with_every_field_for_a_lora_without_it(self):
        file = self.add("new")
        catalog.save(file, {"notes": "n"})
        data = sidecar.read(catalog.located(file))
        for field in ("file_name", "model_name", "file_path", "size", "modified", "sha256", "base_model", "preview_url"):
            self.assertIn(field, data)

    def test_keeps_a_broken_metadata_file_aside_instead_of_writing_over_it(self):
        file = self.add("a", "{broken")
        catalog.save(file, {"notes": "n"})
        self.assertEqual((self.root / "a.metadata.json.damaged").read_text(), "{broken")

    def test_makes_a_preview_of_a_picture_and_keeps_the_old_one_in_the_trash(self):
        file = self.add("a", {}, previews=[".jpeg"])
        path = catalog.located(file)
        catalog.put_preview(path, picture())
        with Image.open(sidecar.preview(path)) as image:
            self.assertEqual((image.format, image.width), ("WEBP", catalog.PREVIEW_WIDTH))
        self.assertFalse((self.root / "a.jpeg").exists())
        self.assertEqual(len(list((self.root / catalog.TRASH / "previews").rglob("a.jpeg"))), 1)
        with self.assertRaises(catalog.Refused):
            catalog.put_preview(path, b"not a picture")
        bomb = io.BytesIO()
        Image.new("1", (20000, 20000)).save(bomb, "PNG")
        with self.assertRaises(catalog.Refused):
            catalog.put_preview(path, bomb.getvalue())

    def test_takes_a_preview_picture_only_from_the_output_folder(self):
        (self.home / "output" / "a.png").write_bytes(b"p")
        self.assertEqual(catalog.picture_bytes(picture="a.png"), b"p")
        self.assertEqual(catalog.picture_bytes(data_url="data:image/png;base64," + base64.b64encode(b"q").decode()), b"q")
        with self.assertRaises(catalog.Refused):
            catalog.picture_bytes(picture="../user/secret.json")

    def test_caches_listing_paths_and_previews(self):
        file_a = self.add("a", {"model_name": "Alpha"}, previews=[".jpeg"])
        file_b = self.add("b", {"model_name": "Beta"})
        calls = 0
        original = folder_paths.get_filename_list

        def counted(kind):
            nonlocal calls
            calls += 1
            return original(kind)

        folder_paths.get_filename_list = counted
        first = catalog.listing()
        self.assertEqual([item["title"] for item in first], ["Alpha", "Beta"])
        self.assertEqual(calls, 1)

        # Repeated listing, located, and preview_path hit the caches
        self.assertIs(catalog.listing(), first)
        self.assertEqual(catalog.located(file_a), self.root / file_a)
        self.assertEqual(catalog.preview_path(file_a), self.root / "a.jpeg")
        self.assertIsNone(catalog.preview_path(file_b))
        self.assertEqual(calls, 1)

        # Editing one item refreshes only that item and keeps list order right
        catalog.save(file_a, {"title": "Zulu"})
        self.assertEqual([item["title"] for item in catalog.listing()], ["Beta", "Zulu"])
        self.assertEqual(calls, 1)

        # Replacing a preview updates both _list_cache and _preview_cache
        catalog.put_preview(self.root / file_b, picture())
        self.assertEqual(catalog.preview_path(file_b), self.root / "b.webp")
        self.assertTrue(next(item for item in catalog.listing() if item["file"] == file_b)["preview"].endswith("&as=.webp"))
        self.assertEqual(calls, 1)

        # Missing names are not cached negatively (and check folder_paths once)
        self.assertIsNone(catalog.preview_path("missing.safetensors"))
        self.assertNotIn("missing.safetensors", catalog._preview_cache)
        self.assertEqual(calls, 2)

        # After TTL expires, listing rescans
        catalog._list_cache_at -= catalog._LIST_TTL
        catalog.listing()
        self.assertEqual(calls, 3)

    def test_invalidates_cache_when_files_appear_or_disappear(self):
        file_a = self.add("a", {"model_name": "Alpha"})
        self.assertEqual(self.names(), ["a"])

        # A newly added file invalidated via forget(path) triggers a rescan
        file_b = self.add("b", {"model_name": "Beta"})
        catalog.forget(self.root / file_b)
        self.assertEqual(self.names(), ["a", "b"])

        # A failed/absent target passed to forget does not wipe the warm cache
        warm = catalog.listing()
        catalog.forget(self.root / "absent.safetensors")
        self.assertIs(catalog._list_cache, warm)

        # Removing a file drops stale cache entries and invalidates the list
        (self.root / file_a).unlink()
        catalog.forget(self.root / file_a)
        self.assertIsNone(catalog._list_cache)
        self.assertNotIn(file_a, catalog._path_cache)
        self.assertEqual(self.names(), ["b"])
        self.assertIsNone(catalog.located(file_a))

    def test_re_resolves_preview_and_path_when_cached_files_vanish(self):
        file_a = self.add("a", previews=[".jpeg"])
        catalog.listing()
        (self.root / "a.jpeg").unlink()
        (self.root / "a.webp").write_bytes(b"w")
        self.assertEqual(catalog.preview_path(file_a), self.root / "a.webp")

        path = catalog.located(file_a)
        path.unlink()
        self.assertIsNone(catalog.located(file_a))
        self.assertNotIn(file_a, catalog._path_cache)


class Files(Folders):
    def full(self, name="a.b"):
        file = self.add(f"anima/{name}", None, previews=[".jpeg"])
        path = catalog.located(file)
        sidecar.write(path, {**sidecar.fresh(path), "preview_url": sidecar.beside(path, ".jpeg").as_posix()})
        return file

    def test_renames_a_lora_with_all_that_bears_its_name(self):
        file = self.full()
        # A LoRA whose name only begins the same is left alone
        self.add("anima/a", {})
        self.assertEqual(files.rename(file, "fox"), {"name": "anima/fox"})
        self.assertEqual(sorted(path.name for path in (self.root / "anima").iterdir()),
                         ["a.metadata.json", "a.safetensors", "fox.jpeg", "fox.metadata.json", "fox.safetensors"])
        data = sidecar.read(self.root / "anima" / "fox.safetensors")
        self.assertEqual((data["file_name"], data["model_name"], Path(data["preview_url"]).name), ("fox", "fox", "fox.jpeg"))

    def test_never_writes_over_a_file(self):
        file = self.full()
        self.add("anima/taken", {})
        with self.assertRaises(catalog.Refused):
            files.rename(file, "taken")
        self.assertIn("anima/a.b", self.names())

    def test_leaves_no_copy_behind_when_a_move_fails_half_way(self):
        file = self.full()

        def across_drives(source, target):
            # To another drive a move is a copy and a removal, and a file in use is not removed
            shutil.copy2(source, target)
            if source.suffix == ".safetensors":
                raise PermissionError(13, "in use")
            source.unlink()

        with mock.patch.object(files.shutil, "move", across_drives), self.assertRaises(catalog.Refused):
            files.move(file, str(self.other), "")
        self.assertFalse((self.other / "a.b.safetensors").exists())
        self.assertIn("anima/a.b", self.names())

    def test_moves_to_a_folder_of_another_root(self):
        file = self.full()
        self.assertEqual(files.move(file, str(self.other), "styles/new"), {"name": "styles/new/a.b"})
        self.assertTrue((self.other / "styles" / "new" / "a.b.metadata.json").is_file())

    def test_makes_folders_and_removes_only_empty_ones(self):
        file = self.full()
        self.assertEqual(files.make_folder(str(self.root), "anima", "styles"), {"folder": "anima/styles"})
        for root, parent, name in [(str(self.root), "anima", "styles"), (str(self.root), "..", "x"), (str(self.root), "", "a/b"),
                                   (str(self.home), "", "x")]:
            with self.assertRaises(catalog.Refused, msg=(parent, name)):
                files.make_folder(root, parent, name)
        for folder in ("anima", "", "..", "missing"):
            with self.assertRaises(catalog.Refused, msg=folder):
                files.drop_folder(folder)
        self.assertEqual(files.move(file, None, "anima/styles"), {"name": "anima/styles/a.b"})
        self.assertTrue((self.root / "anima" / "styles" / "a.b.safetensors").is_file())
        files.make_folder(str(self.root), "", "empty")
        files.make_folder(str(self.other), "", "empty")
        (self.root / ".cache").mkdir()
        self.assertNotIn(".cache", files.folders()[0]["folders"])
        files.drop_folder("empty")
        self.assertFalse((self.root / "empty").exists() or (self.other / "empty").exists())

    def test_refuses_what_would_leave_the_folders(self):
        file = self.full()
        for root, folder in [(str(self.home), ""), (str(self.root), ".."), (str(self.root), "a/../.."), (str(self.root), "C:/x"), (str(self.root), catalog.TRASH)]:
            with self.assertRaises(catalog.Refused, msg=(root, folder)):
                files.move(file, root, folder)
        for name in ("", "..", "a/b", "con", ".hidden"):
            with self.assertRaises(catalog.Refused, msg=name):
                files.rename(file, name)

    def test_deletes_into_a_trash_and_brings_back(self):
        file = self.full()
        files.delete(file)
        self.assertEqual(self.names(), [])
        [gone] = files.trashed()
        self.assertEqual((gone["name"], gone["root"]), ("anima/a.b.safetensors", str(self.root)))
        files.restore(gone["root"], gone["id"])
        self.assertEqual(self.names(), ["anima/a.b"])
        self.assertTrue((self.root / "anima" / "a.b.jpeg").is_file())
        self.assertEqual(files.trashed(), [])
        with self.assertRaises(catalog.Refused):
            files.restore(str(self.root), "..")

    def test_finds_the_same_file_twice(self):
        self.add("one", content=b"same")
        self.add("sub/two", content=b"same")
        self.add("three", content=b"else")
        [group] = files.duplicates()
        self.assertEqual(sorted(item["name"] for item in group), ["one", "sub/two"])


class Keys(unittest.TestCase):
    def test_gives_the_key_only_to_civitai_over_https(self):
        self.assertTrue(civitai.keyed("https://civitai.com/api/download/models/5"))
        self.assertTrue(civitai.keyed("https://www.civitai.red/api/download/models/5"))
        for url in ("http://civitai.com/api/download/models/5", "https://civitai.com.evil.example/x",
                    "https://evil.example/civitai.com", "https://127.0.0.1:8188/x", "file:///etc/passwd", ""):
            self.assertFalse(civitai.keyed(url), url)


class Civitai(Folders, unittest.IsolatedAsyncioTestCase):
    """The whole way of the requests, against a Civitai of our own."""

    CONTENT = b"the weights" * 1000

    async def asyncSetUp(self):
        self.setUp()
        self.digest = hashlib.sha256(self.CONTENT).hexdigest()
        self.authorizations = []
        self.sent_hash = self.digest
        app = web.Application()
        app.router.add_get("/api/v1/model-versions/by-hash/{hash}", self.by_hash)
        app.router.add_get("/api/v1/model-versions/{id}", self.by_id)
        app.router.add_get("/api/v1/models/{id}", self.model)
        app.router.add_get("/get/{name}", self.redirect)
        self.cdn_hook = self.cdn
        async def storage(request):
            return await self.cdn_hook(request)

        app.router.add_get("/cdn/file", storage)
        app.router.add_get("/picture.png", self.image)
        self.civitai = TestServer(app)
        await self.civitai.start_server()
        self.addAsyncCleanup(self.civitai.close)
        self.base = str(self.civitai.make_url("")).rstrip("/")
        kept = (civitai.APIS, civitai.secure, civitai.keyed, civitai.PAUSE)
        # The server of the test stands for Civitai: it is the one host the key may go to
        civitai.APIS, civitai.secure, civitai.keyed, civitai.PAUSE = (
            [f"{self.base}/api/v1"], lambda url: True, lambda url: url.startswith(self.base), 0)
        self.addCleanup(lambda: [setattr(civitai, name, value) for name, value in zip(("APIS", "secure", "keyed", "PAUSE"), kept)])

        page = web.Application()
        page.add_routes(server.PromptServer.instance.routes)
        self.page = TestClient(TestServer(page))
        await self.page.start_server()
        self.addAsyncCleanup(self.page.close)

    def version(self, number=11):
        return {
            "id": number, "modelId": 7, "name": f"v{number}", "baseModel": "Anima", "trainedWords": ["inkwash"],
            "images": [{"url": f"{self.base}/picture.png", "type": "image", "nsfwLevel": 1, "meta": {"prompt": "a fox"}}],
            "files": [{"name": "ink.safetensors", "primary": True, "sizeKB": len(self.CONTENT) / 1024,
                       "hashes": {"SHA256": self.sent_hash.upper()}, "downloadUrl": f"{self.base}/get/ink"}],
        }

    async def by_hash(self, request):
        return web.json_response(self.version()) if request.match_info["hash"] == self.digest else web.json_response({}, status=404)

    async def by_id(self, request):
        return web.json_response(self.version(int(request.match_info["id"])))

    async def model(self, request):
        return web.json_response({"id": 7, "name": "Ink wash", "type": "LORA", "tags": ["style"], "description": "<p>ink</p>",
                                  "creator": {"username": "who"}, "modelVersions": [self.version(12), self.version(11)]})

    async def redirect(self, request):
        self.authorizations.append(request.headers.get("Authorization"))
        # Another host name for the same server, as the storage of Civitai is another host
        raise web.HTTPFound(f"http://localhost:{self.civitai.port}/cdn/file")

    async def cdn(self, request):
        self.authorizations.append(request.headers.get("Authorization"))
        return web.Response(body=self.CONTENT)

    async def image(self, request):
        return web.Response(body=picture(), content_type="image/png")

    async def call(self, path, body=None, status=200):
        url = f"/anima-studio/loras{path}"
        response = await (self.page.get(url) if body is None else self.page.post(url, json=body))
        self.assertEqual(response.status, status, await response.text())
        return await response.json()

    async def finished(self):
        for task in list(downloads.tasks.values()):
            await task
        return (await self.call("/downloads"))["jobs"]

    async def test_tells_a_refusal_by_a_key(self):
        answer = await self.call("/card?name=gone.safetensors", status=400)
        self.assertEqual(answer, {"error": "server.noSuchLora", "params": {}})
        await self.call("/save", {}, status=400)

    async def test_never_gives_the_key_back(self):
        self.assertEqual(await self.call("/key"), {"set": False})
        self.assertEqual(await self.call("/key", {"key": " secret "}), {"set": True})
        self.assertEqual((await self.call("/key"), civitai.key()), ({"set": True}, "secret"))

    async def test_finds_a_file_by_its_hash(self):
        file = self.add("ink", content=self.CONTENT)
        card = await self.call("/fetch", {"file": file})
        self.assertEqual((card["title"], card["base"], card["words"], card["tags"], card["creator"], card["known"]),
                         ("Ink wash", "Anima", ["inkwash"], ["style"], "who", True))
        self.assertTrue(card["preview"].endswith("as=.webp"))
        self.add("stranger", content=b"unknown")
        answer = await self.call("/fetch", {"file": "stranger.safetensors"}, status=400)
        self.assertEqual(answer["error"], "server.civitaiNoFile")

    async def test_downloads_by_a_link_and_keeps_the_key_from_the_storage(self):
        await self.call("/key", {"key": "secret"})
        found = await self.call("/resolve", {"url": "https://civitai.com/models/7?modelVersionId=11"})
        self.assertEqual((found["title"], found["chosen"], [version["id"] for version in found["versions"]]), ("Ink wash", 11, [12, 11]))
        await self.call("/download", {"version": 11, "root": str(self.root), "folder": "anima"})
        [job] = await self.finished()
        self.assertEqual((job["state"], job["done"]), ("done", len(self.CONTENT)), job["error"])
        self.assertEqual(self.authorizations, ["Bearer secret", None])
        [item] = (await self.call(""))["items"]
        self.assertEqual((item["name"], item["title"], item["known"]), ("anima/ink", "Ink wash", True))
        await self.call("/download", {"version": 11, "root": str(self.root), "folder": "anima"}, status=400)
        found = await self.call("/resolve", {"url": "https://civitai.red/models/7"})
        self.assertEqual([version["installed"] for version in found["versions"]], [False, True])

    async def test_throws_away_a_damaged_download(self):
        self.sent_hash = "0" * 64
        await self.call("/download", {"version": 11, "root": str(self.root), "folder": ""})
        [job] = await self.finished()
        self.assertEqual(job["state"], "error")
        self.assertEqual(list(self.root.iterdir()), [])
        await self.call("/cancel", {"id": job["id"]})
        self.assertEqual(downloads.jobs, {})

    async def test_does_not_write_over_a_file_that_took_the_name_meanwhile(self):
        cdn = self.cdn

        async def taken(request):
            (self.root / "ink.safetensors").write_bytes(b"mine")
            return await cdn(request)

        self.cdn_hook = taken
        await self.call("/download", {"version": 11, "root": str(self.root), "folder": ""})
        [job] = await self.finished()
        self.assertEqual((job["state"], job["error"]), ("error", "server.fileExists"))
        self.assertEqual((self.root / "ink.safetensors").read_bytes(), b"mine")
        self.assertEqual([path.name for path in self.root.iterdir()], ["ink.safetensors"])

    async def test_takes_only_links_to_civitai(self):
        for url in ("https://evil.example/models/7", "https://civitai.com.evil.example/models/7", "file:///models/7", "https://civitai.com/user/x"):
            await self.call("/resolve", {"url": url}, status=400)

    async def test_finds_newer_versions(self):
        self.add("ink", {"base_model": "Anima", "civitai": {"id": 11, "modelId": 7}})
        answer = await self.call("/updates", {})
        self.assertEqual((answer["asked"], [item["version"] for item in answer["found"]]), (1, ["v12"]))

    async def test_serves_cached_preview_and_404_when_missing(self):
        file = self.add("ink", previews=[".png"])
        response = await self.page.get(f"/anima-studio/loras/preview?name={file}")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers.get("Cache-Control"), "max-age=86400")
        self.assertEqual(await response.read(), b"p")
        missing = await self.page.get("/anima-studio/loras/preview?name=missing.safetensors")
        self.assertEqual(missing.status, 404)

    async def test_download_invalidates_a_warm_list_cache(self):
        self.assertEqual((await self.call(""))["items"], [])
        await self.call("/download", {"version": 11, "root": str(self.root), "folder": "anima"})
        [job] = await self.finished()
        self.assertEqual(job["state"], "done", job["error"])
        [item] = (await self.call(""))["items"]
        self.assertEqual((item["name"], item["title"]), ("anima/ink", "Ink wash"))


if __name__ == "__main__":
    unittest.main()
