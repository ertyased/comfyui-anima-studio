"""Who may talk to the routes of the studio: the Host, the Origin and the way a body is sent.

    <ComfyUI>/.venv/Scripts/python -m unittest discover -s tests
"""

import importlib
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

studio = sys.modules.setdefault("studio", types.ModuleType("studio"))
studio.__path__ = [str(Path(__file__).parent.parent)]
guard = importlib.import_module("studio.guard")


class Hosts(unittest.TestCase):
    def test_lets_in_addresses_and_the_names_of_the_computer_itself(self):
        for host in ("127.0.0.1:8188", "localhost:8188", "[::1]:8188", "192.168.1.20:8188", "my-pc.local", "box.tail1234.ts.net:8188"):
            self.assertTrue(guard.welcome(host), host)

    def test_refuses_the_names_of_other_sites_and_what_is_no_name(self):
        for host in ("evil.example", "evil.example:8188", "localhost.evil.example", "127.0.0.1.evil.example", "", ":8188", "a b"):
            self.assertFalse(guard.welcome(host), host)

    def test_lets_in_the_names_the_user_lists(self):
        with mock.patch.dict("os.environ", {"ANIMA_STUDIO_HOSTS": "art.home, Studio.example.org"}):
            self.assertTrue(guard.welcome("studio.example.org:8188"))
            self.assertTrue(guard.welcome("art.home"))
            self.assertFalse(guard.welcome("other.example.org"))


class Requests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        async def answer(request):
            return web.json_response({"ok": True})

        app = web.Application()
        guard.install(app)
        for path in ("/anima-studio", "/anima-studio/x", "/other"):
            app.router.add_route("*", path, answer)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def status(self, method, path, **kwargs):
        async with self.client.request(method, path, **kwargs) as answer:
            return answer.status

    async def test_reads_only_from_a_name_of_its_own(self):
        self.assertEqual(await self.status("GET", "/anima-studio/x"), 200)
        self.assertEqual(await self.status("GET", "/anima-studio/x", headers={"Host": "evil.example:8188"}), 403)
        self.assertEqual(await self.status("GET", "/anima-studio", headers={"Host": "evil.example"}), 403)

    async def test_leaves_the_rest_of_comfyui_alone(self):
        self.assertEqual(await self.status("POST", "/other", data="x", headers={"Host": "evil.example"}), 200)
        self.assertEqual(await self.status("POST", "/anima-studio-other", data="x", headers={"Content-Type": "text/plain"}), 404)

    async def test_takes_a_body_only_as_json_and_from_its_own_page(self):
        self.assertEqual(await self.status("POST", "/anima-studio/x", json={"a": 1}), 200)
        self.assertEqual(await self.status("POST", "/anima-studio/x", data="{}", headers={"Content-Type": "text/plain"}), 415)
        self.assertEqual(await self.status("POST", "/anima-studio/x", data="a=1", headers={"Content-Type": "application/x-www-form-urlencoded"}), 415)
        host = f"127.0.0.1:{self.client.port}"
        self.assertEqual(await self.status("POST", "/anima-studio/x", json={}, headers={"Origin": f"http://{host}"}), 200)
        self.assertEqual(await self.status("POST", "/anima-studio/x", json={}, headers={"Origin": "http://evil.example"}), 403)
        # Reading with an Origin of a page of the same computer is what a page does: not refused here
        self.assertEqual(await self.status("GET", "/anima-studio/x", headers={"Origin": "http://evil.example"}), 200)
