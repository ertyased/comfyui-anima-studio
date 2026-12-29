"""The files of LoRAs: renaming, moving, a trash they can come back from, and doubles.

A LoRA goes with everything that bears its name, and nothing is ever written over.
Nothing leaves the LoRA folders.
"""

import json
import re
import shutil
from pathlib import Path

from . import catalog, sidecar
from .catalog import Refused

# The model file in the trash bears this too, so that ComfyUI does not list it
TRASHED = ".trashed"
FORBIDDEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
RESERVED = re.compile(r"^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$", re.IGNORECASE)


def safe_name(name):
    """A file or folder name as typed, or a refusal."""
    name = str(name).strip().rstrip(". ")
    if not name or FORBIDDEN.search(name) or RESERVED.match(name) or name.startswith(".") or name == catalog.TRASH:
        raise Refused("server.badName", name=name or "—")
    return name


def folder_in(root, folder):
    """A folder of a LoRA root; `folder` is relative to it, empty for the root itself."""
    root = Path(root)
    if root not in catalog.roots():
        raise Refused("server.notLoraFolder")
    target = root
    for piece in str(folder or "").replace("\\", "/").split("/"):
        if piece:
            target = target / safe_name(piece)
    if not target.resolve().is_relative_to(root.resolve()):
        raise Refused("server.folderOutside")
    return target


def folders():
    """{root, folders} of every LoRA folder."""
    found = []
    for root in catalog.roots():
        inside = [path.relative_to(root).as_posix() for path in root.rglob("*") if path.is_dir()]
        # The trash and hidden folders, as ".git", are not the user's to sort LoRAs into
        shown = [each for each in inside if not any(part == catalog.TRASH or part.startswith(".") for part in each.split("/"))]
        found.append({"root": str(root), "folders": sorted(shown)})
    return found


def make_folder(root, parent, name):
    """A new folder inside `parent` of a LoRA root; its path relative to the root."""
    target = folder_in(root, parent) / safe_name(name)
    if target.exists():
        raise Refused("server.alreadyThere", name=target.name)
    target.mkdir(parents=True)
    return {"folder": target.relative_to(root).as_posix()}


def drop_folder(folder):
    """Removes a folder that holds nothing, from every LoRA root that has it."""
    there = [target for root in catalog.roots() if (target := folder_in(root, folder)) != root and target.is_dir()]
    if not there:
        raise Refused("server.badRequest")
    for target in there:
        if any(target.iterdir()):
            raise Refused("server.folderNotEmpty")
    for target in there:
        target.rmdir()


def companions(path):
    """The files that go with a LoRA, itself first."""
    return [path] + [found for ending in sidecar.COMPANIONS if (found := sidecar.beside(path, ending)).is_file()]


def carry(path, folder, stem):
    """Moves a LoRA and its companions into `folder` under the name `stem`; the new path."""
    moves = [(source, folder / (stem + source.name[len(path.stem):])) for source in companions(path)]
    taken = [target.name for source, target in moves if target.exists() and not target.samefile(source)]
    if taken:
        raise Refused("server.alreadyThere", name=taken[0])
    folder.mkdir(parents=True, exist_ok=True)
    done = []
    try:
        for source, target in moves:
            shutil.move(source, target)
            done.append((source, target))
    except OSError as error:
        # A move to another drive is a copy and then a removal: a copy whose original is
        # still there goes, or the LoRA would be left in both places
        if source.exists() and target.exists() and not target.samefile(source):
            target.unlink()
        for source, target in reversed(done):
            shutil.move(target, source)
        raise Refused("server.notMoved", problem=error.strerror or error)
    return moves[0][1]


def repoint(path, old_stem):
    """Keeps the metadata of a LoRA true to where it lies now."""
    if not sidecar.metadata_file(path).is_file():
        return

    def change(data):
        preview = Path(data.get("preview_url") or "").name
        data.update(file_name=path.stem, file_path=path.as_posix())
        if preview.startswith(old_stem):
            data["preview_url"] = (path.parent / (path.stem + preview[len(old_stem):])).as_posix()
        if data.get("model_name") == old_stem:
            data["model_name"] = path.stem

    sidecar.update(path, change)


def moved(source, folder, stem):
    root = catalog.root_of(source)
    path = carry(source, folder, stem)
    repoint(path, source.stem)
    catalog.forget(source)
    catalog.forget(path)
    root = catalog.root_of(path) or root
    return {"name": catalog.name_of(path.relative_to(root).as_posix())}


def rename(file, name):
    source = catalog.required(file)
    return moved(source, source.parent, safe_name(str(name).removesuffix(".safetensors")))


def move(file, root, folder):
    """Into `folder` of `root`; without a root, of the one the LoRA lies in."""
    source = catalog.required(file)
    return moved(source, folder_in(root or catalog.root_of(source), folder), source.stem)


def delete(file):
    """Puts a LoRA into the trash of its root."""
    source = catalog.required(file)
    root = catalog.root_of(source)
    names = [each.name for each in companions(source)]
    number = catalog.moment()
    bin_ = root / catalog.TRASH / number
    bin_.mkdir(parents=True)
    path = carry(source, bin_, source.stem)
    path.rename(path.with_name(path.name + TRASHED))
    about = {"folder": source.parent.relative_to(root).as_posix(), "model": source.name, "files": names}
    (bin_ / "trashed.json").write_text(json.dumps(about, ensure_ascii=False), encoding="utf-8")
    catalog.forget(source)


def trashed():
    """The deleted LoRAs, newest first."""
    found = []
    for root in catalog.roots():
        for about in (root / catalog.TRASH).glob("*/trashed.json"):
            try:
                data = json.loads(about.read_text(encoding="utf-8"))
                model = about.parent / (data["model"] + TRASHED)
                folder = "" if data["folder"] == "." else data["folder"] + "/"
                found.append({"root": str(root), "id": about.parent.name, "name": folder + data["model"], "size": model.stat().st_size})
            except (OSError, ValueError, KeyError):
                continue
    return sorted(found, key=lambda item: item["id"], reverse=True)


def restore(root, number):
    if Path(root) not in catalog.roots() or safe_name(number) != number:
        raise Refused("server.notInTrash")
    bin_ = Path(root) / catalog.TRASH / number
    try:
        data = json.loads((bin_ / "trashed.json").read_text(encoding="utf-8"))
        names, model, folder = data["files"], data["model"], folder_in(root, "" if data["folder"] == "." else data["folder"])
    except (OSError, ValueError, KeyError):
        raise Refused("server.notInTrash")
    moves = [(bin_ / (name + (TRASHED if name == model else "")), folder / name) for name in names]
    if any(target.exists() for _, target in moves):
        raise Refused("server.oldPlaceTaken")
    folder.mkdir(parents=True, exist_ok=True)
    for source, target in moves:
        if source.is_file():
            shutil.move(source, target)
    (bin_ / "trashed.json").unlink()
    if not any(bin_.iterdir()):
        bin_.rmdir()
    catalog.forget(folder / model)


def duplicates():
    """Groups of LoRAs that are the same file: equal in size, then in hash."""
    by_size = {}
    for file, path in catalog.files():
        by_size.setdefault(path.stat().st_size, []).append((file, path))
    groups = []
    for same in (each for each in by_size.values() if len(each) > 1):
        by_hash = {}
        for file, path in same:
            by_hash.setdefault(sidecar.sha256(path), []).append({"file": file, "name": catalog.name_of(file), "path": str(path)})
        groups.extend(each for each in by_hash.values() if len(each) > 1)
    return groups
