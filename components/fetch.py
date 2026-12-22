"""Downloading the components: one at a time, with progress, each checked by its size."""

import asyncio
import itertools
import shutil
from pathlib import Path

import aiohttp

from ..loralib.catalog import Refused
from . import catalog

# A large file may take long; only silence ends it
TIMEOUT = aiohttp.ClientTimeout(total=None, sock_connect=30, sock_read=120)
# A broken connection is tried again from where it stopped
TRIES = 4
PAUSE = 3
# id of a component -> what the page is told of its download
jobs = {}
tasks = {}
numbers = itertools.count(1)
turn = None


def target_of(component, folders, chosen=None):
    """Where a file goes: the folder the user has chosen, by its place in the list of those
    ComfyUI reads, or else the one named after its kind, or else the first. The first one of
    `diffusion_models` is the old `unet`."""
    paths = folders(component.folder)
    if not paths:
        raise Refused("server.noFolder", folder=component.folder)
    if chosen is not None:
        if not 0 <= chosen < len(paths):
            raise Refused("server.noFolder", folder=component.folder)
        return Path(paths[chosen]) / component.file
    named = next((path for path in paths if Path(path).name == component.folder), paths[0])
    return Path(named) / component.file


async def receive(job, client, url, size, part, before):
    """Reads a file into `part`, going on from what an earlier try has left there. `before` is
    what the files ahead of it in the same download came to."""
    have = part.stat().st_size if part.exists() else 0
    headers = {"Range": f"bytes={have}-"} if have else {}
    async with client.get(url, allow_redirects=True, headers=headers) as response:
        if response.status == 416 and have == size:
            return
        if response.status not in (200, 206):
            raise Refused("server.hubStatus", status=response.status)
        if "text/html" in response.headers.get("Content-Type", ""):
            raise Refused("server.pageInstead")
        # A server that sent the whole file again takes the file from its start
        if response.status == 200:
            have = 0
        job["done"] = before + have
        if shutil.disk_usage(part.parent).free < size - have:
            raise Refused("server.noSpace")
        with part.open("ab" if have else "wb") as stream:
            async for block in response.content.iter_chunked(1 << 20):
                await asyncio.to_thread(stream.write, block)
                job["done"] += len(block)


async def fetch_file(job, client, url, size, target, before):
    part = target.with_name(target.name + ".part")
    # A broken connection leaves the part for the next try, or the next start
    keep = False
    try:
        for attempt in range(TRIES):
            try:
                await receive(job, client, url, size, part, before)
                break
            except (aiohttp.ClientError, asyncio.TimeoutError, OSError):
                keep = True
                if attempt == TRIES - 1:
                    raise
                await asyncio.sleep(PAUSE)
        keep = False
        if part.stat().st_size != size:
            raise Refused("server.badSize")
        part.replace(target)
    except asyncio.CancelledError:
        keep = False
        raise
    finally:
        if not keep:
            part.unlink(missing_ok=True)


async def run(component, target, session=aiohttp.ClientSession):
    job = jobs[component.id]
    if component.parts:
        files = [(url, size, target / name) for name, url, size in component.parts]
    else:
        files = [(component.url, component.size, target)]
    try:
        async with turn:
            job["state"] = "loading"
            async with session(timeout=TIMEOUT) as client:
                before = 0
                for url, size, path in files:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    # A file of a folder that an earlier try has finished is not asked for again
                    if not (component.parts and path.is_file() and path.stat().st_size == size):
                        await fetch_file(job, client, url, size, path, before)
                    before += size
                    job["done"] = before
        job["state"] = "done"
    except asyncio.CancelledError:
        job["state"] = "cancelled"
    except Refused as error:
        job.update(state="error", error=error.code, errorParams=error.params)
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as error:
        job.update(state="error", error="server.failed", errorParams={"problem": str(error) or type(error).__name__})
    finally:
        tasks.pop(component.id, None)


def start(component_id, folders, listing, session=aiohttp.ClientSession, chosen=None):
    """Queues the download of a component of the list."""
    global turn
    component = catalog.by_id(component_id)
    if component is None:
        raise Refused("server.noSuchComponent")
    if catalog.has_file(component, listing):
        raise Refused("server.fileExists", name=component.file)
    if component_id in tasks:
        raise Refused("server.alreadyLoading")
    target = target_of(component, folders, chosen)
    jobs[component_id] = {"id": component_id, "number": next(numbers), "done": 0, "total": component.size,
                          "state": "waiting", "error": "", "errorParams": {}}
    turn = turn or asyncio.Lock()
    tasks[component_id] = asyncio.create_task(run(component, target, session))


def cancel(component_id):
    task = tasks.pop(component_id, None)
    if task:
        # A task cancelled before it began never gets to say so itself
        jobs[component_id]["state"] = "cancelled"
        task.cancel()
