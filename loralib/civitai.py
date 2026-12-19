"""What is asked of Civitai: only when a button is pressed, and only of Civitai.

The API key is kept in the ComfyUI user folder above the part the browser can read,
and is sent to Civitai alone.
"""

import asyncio
import json
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit

import aiohttp

import folder_paths

from . import catalog, sidecar
from .catalog import Refused

# The first also serves the models for adults, the second is there if the first refuses
APIS = ["https://civitai.red/api/v1", "https://civitai.com/api/v1"]
SITE = "https://civitai.com"
PAGE_HOSTS = ("civitai.com", "civitai.red", "civitai.green")
# Between the requests of a long round, to stay within what Civitai allows
PAUSE = 0.4
USER_AGENT = "anima-studio"
TIMEOUT = aiohttp.ClientTimeout(total=60)


def key_file():
    return Path(folder_paths.get_user_directory()) / "anima-studio-civitai.json"


def key():
    try:
        return json.loads(key_file().read_text(encoding="utf-8")).get("key", "")
    except (OSError, ValueError, AttributeError):
        return ""


def set_key(value):
    key_file().parent.mkdir(parents=True, exist_ok=True)
    sidecar.replace(key_file(), json.dumps({"key": value.strip()}))


def session(timeout=TIMEOUT):
    return aiohttp.ClientSession(timeout=timeout, headers={"User-Agent": USER_AGENT})


def authorized():
    return {"Authorization": f"Bearer {key()}"} if key() else {}


async def ask(client, path):
    """The answer of the API to `path`; None if it has no such thing."""
    problem = ""
    for api in APIS:
        try:
            async with client.get(api + path, headers=authorized()) as response:
                if response.status == 200:
                    return await response.json(content_type=None)
                if response.status == 404:
                    return None
                if response.status == 429:
                    raise Refused("server.civitaiBusy")
                problem = f"HTTP {response.status}"
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError) as error:
            problem = str(error) or type(error).__name__
    raise Refused("server.civitaiDown", problem=problem)


def parse_link(url):
    """(model id, version id) of a link to a model or to a download; either may be None."""
    parts = urlsplit(str(url).strip())
    host = (parts.hostname or "").removeprefix("www.")
    if parts.scheme not in ("http", "https") or host not in PAGE_HOSTS:
        raise Refused("server.needCivitaiLink")
    path = [piece for piece in parts.path.split("/") if piece]
    version = parse_qs(parts.query).get("modelVersionId", [""])[0]
    if path[:3] == ["api", "download", "models"] and len(path) > 3 and path[3].isdigit():
        return None, int(path[3])
    if path[:1] == ["models"] and len(path) > 1 and path[1].isdigit():
        return int(path[1]), int(version) if version.isdigit() else None
    if path[:1] == ["model-versions"] and len(path) > 1 and path[1].isdigit():
        return None, int(path[1])
    raise Refused("server.noModelInLink")


def main_file(version):
    """The LoRA file of a version."""
    files = [file for file in version.get("files") or [] if str(file.get("name", "")).endswith(".safetensors")]
    return next((file for file in files if file.get("primary")), files[0] if files else None)


def record(data, version, model):
    """Writes what Civitai tells of a version into the metadata of a LoRA."""
    model = model or {}
    brief = version.get("model") or {}
    civitai = {key: value for key, value in version.items() if key != "model"}
    civitai["modelId"] = version.get("modelId") or model.get("id")
    civitai["model"] = {
        "name": model.get("name") or brief.get("name"), "type": model.get("type") or brief.get("type"),
        "nsfw": model.get("nsfw", brief.get("nsfw")), "tags": model.get("tags") or [],
        "description": model.get("description") or "",
    }
    civitai["creator"] = model.get("creator") or version.get("creator") or {}
    edited = data.get(catalog.EDITED) or []
    # Words typed by hand are kept, also where Civitai has none
    theirs = None if "words" in edited else version.get("trainedWords")
    civitai["trainedWords"] = theirs or catalog.words_of(data)
    told = {
        "title": ("model_name", civitai["model"]["name"]),
        "base": ("base_model", version.get("baseModel")),
        "tags": ("tags", civitai["model"]["tags"]),
    }
    data.update({field: value for key, (field, value) in told.items() if value and key not in edited})
    data.update(
        civitai=civitai, from_civitai=True,
        modelDescription=civitai["model"]["description"] or data.get("modelDescription") or "",
    )


async def fetch_preview(client, path, version):
    """Gives a LoRA without a preview the first picture Civitai shows for its version."""
    images = [image for image in version.get("images") or [] if secure(str(image.get("url", "")))]
    images.sort(key=lambda image: image.get("type") == "video")
    if not images or sidecar.preview(path):
        return
    image = images[0]
    try:
        async with client.get(image["url"]) as response:
            if response.status != 200:
                return
            content = await response.read()
        await asyncio.to_thread(catalog.put_preview, path, content, image.get("type") == "video", image.get("nsfwLevel") or 0)
    except (aiohttp.ClientError, asyncio.TimeoutError, Refused):
        pass


async def identify(client, path):
    """Finds the LoRA on Civitai by its hash and writes down what it tells. False if it is not there."""
    digest = await asyncio.to_thread(sidecar.known_hash, path)
    version = await ask(client, f"/model-versions/by-hash/{digest}")
    model = await ask(client, f"/models/{version['modelId']}") if version else None

    def change(data):
        data["sha256"] = digest
        if version:
            record(data, version, model)

    sidecar.update(path, change)
    if version:
        await fetch_preview(client, path, version)
    catalog.forget(path)
    return bool(version)


async def fetch(file):
    path = catalog.required(file)
    async with session() as client:
        if not await identify(client, path):
            raise Refused("server.civitaiNoFile")


def installed():
    """Version ids of the LoRAs there are."""
    return {civitai.get("id") for _, path in catalog.files() if (civitai := sidecar.read(path).get("civitai"))}


async def updates():
    """The LoRAs whose model has a newer version for the same base model, and how many were asked about."""
    have = await asyncio.to_thread(installed)
    by_model = {}
    for file, path in await asyncio.to_thread(lambda: list(catalog.files())):
        data = sidecar.read(path)
        civitai = data.get("civitai") or {}
        if civitai.get("modelId") and civitai.get("id"):
            by_model.setdefault(civitai["modelId"], []).append((file, civitai["id"], data.get("base_model")))
    found = []
    async with session() as client:
        for model_id, mine in by_model.items():
            model = await ask(client, f"/models/{model_id}")
            await asyncio.sleep(PAUSE)
            if not model:
                continue
            for base in {base for _, _, base in mine}:
                # Newest first; ids grow with time
                newer = [version for version in model.get("modelVersions") or []
                         if version.get("baseModel") == base and version.get("id", 0) > max(each for _, each, b in mine if b == base)
                         and version.get("id") not in have]
                if not newer:
                    continue
                latest = max(newer, key=lambda version: version["id"])
                found.append({
                    "file": next(file for file, _, b in mine if b == base),
                    "title": model.get("name") or "",
                    "version": latest.get("name") or "",
                    "link": f"{SITE}/models/{model_id}?modelVersionId={latest['id']}",
                })
    return {"asked": len(by_model), "found": sorted(found, key=lambda item: item["title"].lower())}


def secure(url):
    return urlsplit(url).scheme == "https"


def keyed(url):
    """Whether the key may go to `url`: Civitai itself, over https."""
    parts = urlsplit(url)
    return parts.scheme == "https" and (parts.hostname or "").removeprefix("www.") in PAGE_HOSTS


async def open_download(client, url, hops=5):
    """The response a download is read from. The key goes to Civitai only, not to where it sends on."""
    if not secure(url):
        raise Refused("server.insecureRedirect")
    # The address comes from an answer of the API: the key goes only where Civitai is
    headers = authorized() if keyed(url) else {}
    for _ in range(hops):
        response = await client.get(url, headers=headers, allow_redirects=False)
        if response.status not in (301, 302, 303, 307, 308):
            return response
        target = urljoin(url, response.headers.get("Location", ""))
        response.release()
        if "/login" in urlsplit(target).path:
            raise Refused("server.needApiKey")
        if urlsplit(target).hostname != urlsplit(url).hostname or not keyed(target):
            headers = {}
        if not secure(target):
            raise Refused("server.insecureRedirect")
        url = target
    raise Refused("server.tooManyRedirects")
