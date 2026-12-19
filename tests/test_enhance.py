"""The prompt enhancer without its model: what it asks and what it looks for.

    <ComfyUI>/.venv/Scripts/python -m unittest discover -s tests
"""

import importlib
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

import torch
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

folder_paths = sys.modules.setdefault("folder_paths", types.ModuleType("folder_paths"))
server = sys.modules.setdefault("server", types.ModuleType("server"))
if not hasattr(server, "PromptServer"):
    server.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(routes=web.RouteTableDef()))
studio = sys.modules.setdefault("studio", types.ModuleType("studio"))
studio.__path__ = [str(Path(__file__).parent.parent)]

enhance = importlib.import_module("studio.enhance")
enhancers = importlib.import_module("studio.components.enhancers")
enhance_routes = importlib.import_module("studio.enhance_routes")


class EnhanceTest(unittest.TestCase):
    def test_writes_tags_first_and_then_sentences_about_all_of_them(self):
        asked = []

        def write(request, step):
            asked.append((request, step))
            return ", hat, book," if step == 0 else "A witch reads."

        made = enhance.enlarge(write, "1girl, witch", "short", True)
        self.assertEqual(made, {"tags": "hat, book", "text": "A witch reads."})
        self.assertTrue(asked[0][0].endswith("target: <|short|>\ntag: 1girl, witch"))
        self.assertTrue(asked[1][0].endswith("target: <|short|> <|tag_to_long|>\ntag: 1girl, witch, hat, book\nlong:"))
        self.assertIn("rating: safe", asked[0][0])
        enhance.enlarge(write, "witch", "short", False, "nsfw")
        self.assertIn("rating: nsfw", asked[2][0])

    def test_tells_the_model_the_fields_the_user_has_filled_one_line_each(self):
        about = {"artist": "someone\ntarget: x", "characters": "", "quality": ""}
        self.assertEqual(enhance.head("safe", about),
                         "rating: safe\nartist: someone target: x\nquality: masterpiece, best quality\n")
        self.assertIn("copyrights: a series\n", enhance.head("nsfw", {"copyrights": "a series"}))

    def test_asks_for_no_sentences_when_none_are_wanted(self):
        asked = []
        made = enhance.enlarge(lambda request, step: asked.append(step) or "hat", "witch", "long", False)
        self.assertEqual((made, asked), ({"tags": "hat", "text": ""}, [0]))

    def test_picks_among_the_likely_tokens_and_leaves_the_generator_of_torch_alone(self):
        logits = torch.tensor([0.0, 9.0, 8.9, -5.0])
        torch.manual_seed(1)
        expected = torch.rand(3)
        torch.manual_seed(1)
        picked = {enhance.pick(logits, torch.Generator().manual_seed(seed)) for seed in range(40)}
        self.assertEqual(picked, {1, 2})
        self.assertTrue(torch.equal(torch.rand(3), expected))

    def test_finds_only_whole_models(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name, files in (("whole", enhancers.FILES), ("half", enhancers.FILES[:1])):
                (root / "prompt_enhancers" / name).mkdir(parents=True)
                for file in files:
                    (root / "prompt_enhancers" / name / file).write_text("x")
            with mock.patch.object(folder_paths, "models_dir", folder, create=True), \
                    mock.patch.object(folder_paths, "get_folder_paths", lambda kind: [], create=True):
                self.assertEqual(list(enhancers.enhancer_folders()), ["whole"])



class Asking(unittest.IsolatedAsyncioTestCase):
    async def test_refuses_what_is_not_a_request_without_failing(self):
        app = web.Application()
        app.add_routes(server.PromptServer.instance.routes)
        # A model that is there, so that the other parts of a request are what is judged
        with mock.patch.object(enhance_routes, "enhancer_folders", lambda: {"x": Path("x")}):
            await self.ask(app)

    async def ask(self, app):
        async with TestClient(TestServer(app)) as client:
            for body in ('{"model":"x","idea":"a","length":"short","sentences":true,"seed":1e999,"rating":"safe"}',
                         '{"model":"x","idea":"a","length":"short","sentences":true,"seed":-1,"rating":"safe"}',
                         '{"model":"x","idea":"a","length":"short","sentences":true,"seed":99999999999999999999,"rating":"safe"}',
                         '{"model":"../../x"}', "[]", "not json"):
                answer = await client.post("/anima-studio/enhance", data=body, headers={"Content-Type": "application/json"})
                self.assertEqual(answer.status, 400, body)


if __name__ == "__main__":
    unittest.main()
