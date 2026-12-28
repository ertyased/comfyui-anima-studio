"""Every LoRA ComfyUI can load, as a list and as a card, and the changes made to one by hand."""

import base64
import html
import io
import json
import re
import shutil
import time
from pathlib import Path
from urllib.parse import urlencode

from PIL import Image

import folder_paths

from . import sidecar

TRASH = "_anima_trash"
# The field of the metadata that names what was changed by hand
EDITED = "anima_edited"
PREVIEW_WIDTH = 600
# A folder that names its base model, as "Anima" or "Old - Anima" do and "animals" does not
FOLDER_BASES = {base: re.compile(rf"(?<![a-z]){base}(?![a-z])", re.IGNORECASE) for base in ("Anima", "Illustrious", "Pony")}
# What was read of a LoRA by its file, read again only when its metadata changes
read_before = {}
_list_cache = None
_list_cache_at = 0.0
_LIST_TTL = 300.0
_preview_cache = {}
_path_cache = {}


class Refused(Exception):
    """Something that cannot be done. The page says it in the language of the user:
    `code` is the key of the text, `params` fill its places."""

    def __init__(self, code, **params):
        super().__init__(code)
        self.code = code
        self.params = {name: str(value) for name, value in params.items()}


def roots():
    """The LoRA folders that are there."""
    return [Path(root) for root in folder_paths.get_folder_paths("loras") if Path(root).is_dir()]


def located(file):
    """The path of a LoRA ComfyUI lists; anything else is not found."""
    cached = _path_cache.get(file)
    if cached is not None:
        if cached.is_file():
            return cached
        _path_cache.pop(file, None)
    if file not in folder_paths.get_filename_list("loras"):
        return None
    full = folder_paths.get_full_path("loras", file)
    path = Path(full) if full else None
    if path is not None:
        _path_cache[file] = path
    return path


def required(file):
    path = located(file)
    if not path:
        raise Refused("server.noSuchLora")
    return path


def root_of(path):
    """The LoRA folder a file lies in."""
    for root in roots():
        if path.is_relative_to(root):
            return root
    raise Refused("server.notInLoraFolder")


def number(value, fallback):
    try:
        return float(value)
    except (TypeError, ValueError):
        return fallback


def strengths(data):
    """The strengths noted for a LoRA, 1 if none are."""
    try:
        tips = json.loads(data.get("usage_tips") or "{}")
        strength = number(tips.get("strength"), 1.0)
        clip = number(tips.get("clip_strength", tips.get("clipStrength")), strength)
    except (ValueError, TypeError, AttributeError):
        return 1.0, 1.0
    return strength, clip


def words_of(data):
    return (data.get("civitai") or {}).get("trainedWords") or data.get("trainedWords") or []


def name_of(file):
    """"anima\\x.safetensors" as ComfyUI lists it -> "anima/x"."""
    name = file.replace("\\", "/")
    return name[: name.rfind(".")]


def base_of(data, folder):
    """The base model written beside a LoRA; without one, the one its folders name."""
    written = data.get("base_model")
    if written and written != "Unknown":
        return written
    # The folder closest to the file says the most
    for part in reversed(folder.split("/")):
        for base, named in FOLDER_BASES.items():
            if named.search(part):
                return base
    return ""


def describe(file, path):
    """One LoRA of the list; `file` is its name as ComfyUI has it."""
    name = name_of(file)
    data = sidecar.read(path)
    civitai = data.get("civitai") or {}
    preview = sidecar.preview(path, data.get("preview_url") or "")
    _preview_cache[file] = preview
    stat = path.stat()
    strength, clip = strengths(data)
    folder, _, stem = name.rpartition("/")
    url = ""
    if preview:
        query = urlencode({"name": file, "v": int(preview.stat().st_mtime)})
        # The page tells a video by the end of the address
        url = f"/anima-studio/loras/preview?{query}&as={preview.suffix.lower()}"
    return {
        "name": name,
        "file": file,
        "folder": folder,
        "title": data.get("model_name") or stem,
        "base": base_of(data, folder),
        "tags": data.get("tags") or [],
        "words": words_of(data),
        "strength": strength,
        "clipStrength": clip,
        "favorite": bool(data.get("favorite")),
        "preview": url,
        "nsfwLevel": int(number(data.get("preview_nsfw_level"), 0)),
        "size": stat.st_size,
        "mtime": stat.st_mtime,
        "known": bool(civitai.get("id")),
    }


def changed(path):
    """Tells a LoRA that was changed since it was read."""
    times = []
    for each in (path, sidecar.metadata_file(path)):
        try:
            times.append(each.stat().st_mtime_ns)
        except OSError:
            times.append(0)
    return tuple(times)


def files():
    """(file, path) of every LoRA there is."""
    for file in folder_paths.get_filename_list("loras"):
        full = folder_paths.get_full_path("loras", file)
        if full and TRASH not in file.replace("\\", "/").split("/"):
            yield file, Path(full)


def listing():
    global _list_cache, _list_cache_at
    now = time.monotonic()
    if _list_cache is not None and (now - _list_cache_at) < _LIST_TTL:
        return _list_cache
    items = []
    for file, path in files():
        _path_cache[file] = path
        key = changed(path)
        known = read_before.get(str(path))
        if not known or known[0] != key or known[1]["file"] != file:
            try:
                known = read_before[str(path)] = (key, describe(file, path))
            except OSError:
                # Taken away while the list was made
                continue
        items.append(known[1])
    _list_cache = sorted(items, key=lambda item: item["title"].lower())
    _list_cache_at = now
    return _list_cache


def preview_path(file):
    """The preview file of a LoRA, remembered between requests."""
    if file in _preview_cache:
        found = _preview_cache[file]
        if found is None or found.is_file():
            return found
    path = located(file)
    if not path:
        _preview_cache.pop(file, None)
        return None
    found = sidecar.preview(path)
    _preview_cache[file] = found
    return found


def forget(path):
    global _list_cache, _list_cache_at
    p = Path(path)
    read_before.pop(str(p), None)
    keys = [k for k, v in _path_cache.items() if v == p]
    for k in keys:
        _preview_cache.pop(k, None)
    if _list_cache is not None:
        for i, item in enumerate(_list_cache):
            if _path_cache.get(item["file"]) == p:
                try:
                    key = changed(p)
                    known = read_before[str(p)] = (key, describe(item["file"], p))
                    updated = list(_list_cache)
                    updated[i] = known[1]
                    if updated[i]["title"].lower() != item["title"].lower():
                        updated.sort(key=lambda each: each["title"].lower())
                    _list_cache = updated
                except OSError:
                    for k in keys:
                        _path_cache.pop(k, None)
                    _list_cache = None
                    _list_cache_at = 0.0
                return
        if p.is_file():
            _list_cache = None
            _list_cache_at = 0.0
    if not p.is_file():
        for k in keys:
            _path_cache.pop(k, None)


def plain(text):
    """The text of an HTML description, without anything that could run."""
    text = re.sub(r"(?i)<(br|/p|/h\d|/li|/tr)[^>]*>", "\n", text or "")
    text = html.unescape(re.sub(r"<[^>]*>", "", text))
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def example(image):
    meta = image.get("meta") or {}
    return {
        "url": image.get("url") or "",
        "video": image.get("type") == "video",
        "nsfwLevel": int(number(image.get("nsfwLevel"), 0)),
        "prompt": meta.get("prompt") or "",
        "negative": meta.get("negativePrompt") or "",
        "seed": meta.get("seed"),
        "steps": meta.get("steps"),
        "cfg": meta.get("cfgScale"),
        "sampler": meta.get("sampler") or "",
    }


def card(file):
    """Everything known of one LoRA."""
    path = required(file)
    data = sidecar.read(path)
    civitai = data.get("civitai") or {}
    model = civitai.get("model") or {}
    link = ""
    if civitai.get("modelId"):
        link = f"https://civitai.com/models/{civitai['modelId']}?modelVersionId={civitai.get('id', '')}"
    return {
        **describe(file, path),
        "path": str(path),
        "root": str(root_of(path)),
        "notes": data.get("notes") or "",
        "description": plain(data.get("modelDescription") or model.get("description") or ""),
        "versionNotes": plain(civitai.get("description") or ""),
        "version": civitai.get("name") or "",
        "creator": (civitai.get("creator") or {}).get("username") or "",
        "link": link,
        "examples": [example(image) for image in civitai.get("images") or []],
    }


def save(file, changes):
    """Changes made by hand in the card. Fields not named stay as they are."""
    path = required(file)
    shown = describe(file, path)

    def change(data):
        # What was changed by hand is not written over by what Civitai tells later;
        # a field emptied is left to Civitai again
        edited = set(data.get(EDITED) or [])
        for key in ("title", "base", "tags", "words"):
            if key not in changes:
                continue
            value = changes[key]
            value = [text for each in value if (text := str(each).strip())] if key in ("tags", "words") else str(value).strip()
            if not value:
                edited.discard(key)
            elif value != shown[key]:
                edited.add(key)
        if edited or EDITED in data:
            data[EDITED] = sorted(edited)
        for key, field in (("title", "model_name"), ("base", "base_model"), ("notes", "notes")):
            if key in changes:
                data[field] = str(changes[key]).strip() or (path.stem if key == "title" else "")
        if "favorite" in changes:
            data["favorite"] = bool(changes["favorite"])
        if "tags" in changes:
            data["tags"] = [text for tag in changes["tags"] if (text := str(tag).strip())]
        if "words" in changes:
            civitai = data.get("civitai") or {}
            civitai["trainedWords"] = [text for word in changes["words"] if (text := str(word).strip())]
            data["civitai"] = civitai
        if "strength" in changes or "clipStrength" in changes:
            try:
                tips = json.loads(data.get("usage_tips") or "{}")
            except ValueError:
                tips = {}
            for key, field in (("strength", "strength"), ("clipStrength", "clip_strength")):
                if key not in changes:
                    continue
                if changes[key] is None:
                    tips.pop(field, None)
                else:
                    tips[field] = float(changes[key])
            data["usage_tips"] = json.dumps(tips)

    sidecar.update(path, change)
    forget(path)
    return card(file)


def moment():
    """A folder name of its own in the trash."""
    return f"{time.strftime('%Y%m%d-%H%M%S')}-{time.time_ns() % 10**6:06d}"


def put_preview(path, content, video=False, nsfw_level=0):
    """Makes `content` the preview of a LoRA; the old one goes to the trash."""
    target = sidecar.beside(path, ".mp4" if video else ".webp")
    if not video:
        try:
            with Image.open(io.BytesIO(content)) as image:
                image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
                if image.width > PREVIEW_WIDTH:
                    image = image.resize((PREVIEW_WIDTH, round(image.height * PREVIEW_WIDTH / image.width)))
                buffer = io.BytesIO()
                image.save(buffer, "WEBP", quality=88)
        except (OSError, Image.DecompressionBombError):
            # A picture of a few KB can claim hundreds of megapixels: Pillow refuses it, and so do we
            raise Refused("server.notPicture")
        content = buffer.getvalue()
    old = [found for ending in sidecar.PREVIEWS if (found := sidecar.beside(path, ending)).is_file()]
    if old:
        aside = root_of(path) / TRASH / "previews" / moment()
        aside.mkdir(parents=True, exist_ok=True)
        for found in old:
            shutil.move(found, aside / found.name)
    target.write_bytes(content)
    sidecar.update(path, lambda data: data.update(preview_url=target.as_posix(), preview_nsfw_level=int(nsfw_level)))
    forget(path)


def picture_bytes(data_url=None, picture=None):
    """The picture a preview is made of: one sent by the page, or one the studio has drawn."""
    if data_url:
        try:
            return base64.b64decode(data_url.split(",", 1)[1])
        except (IndexError, ValueError):
            raise Refused("server.pictureUnreadable")
    output = Path(folder_paths.get_output_directory()).resolve()
    path = (output / (picture or "")).resolve()
    if not (path.is_relative_to(output) and path.is_file()):
        raise Refused("server.noSuchPicture")
    return path.read_bytes()
