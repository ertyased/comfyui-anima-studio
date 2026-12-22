"""Who may talk to the routes of the studio.

ComfyUI keeps other sites out by the `Origin` of a request, but only while it listens on the
own computer, and it does not look at the `Host` at all otherwise. Once the page is opened from
a phone (`--listen`, a tunnel), two more things matter:

* the `Host`: a page of another site can make its own name point at this computer (DNS
  rebinding) and then read everything the routes answer. A name that is not an address is
  therefore let in only when it is the computer's own kind of name (`localhost`, `.local`,
  `.ts.net` of Tailscale) or is named in ANIMA_STUDIO_HOSTS, a list separated by commas;
* the way a body is sent: only JSON, so that a form of another site cannot post one.
"""

import ipaddress
import os
from urllib.parse import urlsplit

from aiohttp import web

PREFIX = "/anima-studio"
OWN_ENDINGS = (".local", ".ts.net")
SAFE = ("GET", "HEAD", "OPTIONS")


def extra_hosts():
    return {name.strip().lower() for name in os.environ.get("ANIMA_STUDIO_HOSTS", "").split(",") if name.strip()}


def hostname(host):
    """The name in a `Host` header, without the port and the brackets of an IPv6 address."""
    parts = urlsplit("//" + host)
    try:
        return (parts.hostname or "").lower()
    except ValueError:
        return ""


def welcome(host):
    name = hostname(host)
    if not name:
        return False
    try:
        # An address cannot be pointed elsewhere by a name server
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    return name == "localhost" or name.endswith(OWN_ENDINGS) or name in extra_hosts()


def refusal(request):
    """The reason a request to the studio is refused, or None."""
    if not welcome(request.headers.get("Host", "")):
        return "host"
    origin = request.headers.get("Origin")
    if origin and request.method not in SAFE and urlsplit(origin).netloc.lower() != request.headers.get("Host", "").lower():
        return "origin"
    if request.method not in SAFE and request.can_read_body and request.content_type != "application/json":
        return "type"
    return None


@web.middleware
async def middleware(request, handler):
    if request.path == PREFIX or request.path.startswith(PREFIX + "/"):
        reason = refusal(request)
        if reason:
            return web.json_response({"error": f"guard.{reason}"}, status=403 if reason != "type" else 415)
    return await handler(request)


def install(app):
    app.middlewares.append(middleware)
