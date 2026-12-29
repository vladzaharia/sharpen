"""One call of the app: checked, repeated to the film program, its answer kept in a file."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from http.client import HTTPConnection, HTTPException
from pathlib import Path

from . import settings
from .link import Refused, exchange, slice_of

ID = re.compile(r"[0-9a-f]{16}")
SHA = re.compile(r"[0-9a-f]{64}")
_PATH = re.compile(r"/(?!/)[A-Za-z0-9/._-]*")
# The one path with a query, as a whole.
_ASK = re.compile(r"^/ask\?by=[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
# What skeletons are made from, and nothing else of a record is handed in.
_RECORD = re.compile(r"/record/(paths|places)/(0|[1-9][0-9]{0,2})")
# The doors of the film program.
_DOORS = {
    "GET": {"status", "cache", "clip", "replay", "record", "stills", "evidence", "made"},
    "PUT": {"weights", "cache", "input", "film", "map", "give"},
    "POST": {"run", "read", "authorize", "answer", "bodies"},
}
_HEADER = re.compile(r"X-Hone-[A-Za-z0-9-]{1,32}", re.IGNORECASE)
_VALUE = re.compile(r"[ -~]{0,256}")


@dataclass
class Call:
    id: str
    method: str
    path: str
    type: str
    length: int
    sha: str | None = None
    headers: dict[str, str] = field(default_factory=dict)


def said_headers(headers: Mapping[str, object]) -> dict[str, str]:
    """The `X-Hone-` ones and nothing else."""
    return {
        name: value
        for name, value in headers.items()
        if _HEADER.fullmatch(name) and isinstance(value, str) and _VALUE.fullmatch(value)
    }


def allowed(method: str, path: str) -> bool:
    if method == "GET" and _ASK.fullmatch(path):
        return True
    if method == "PUT" and _RECORD.fullmatch(path):
        return True
    return bool(
        _PATH.fullmatch(path) and ".." not in path and path.split("/")[1] in _DOORS.get(method, ())
    )


def call_of(about: Mapping[str, object]) -> Call | None:
    """The call, or None when it is not one the program is asked."""
    name, method, path = about.get("id"), about.get("method"), about.get("path")
    kind, length, sha = about.get("type"), about.get("length"), about.get("sha")
    headers = about.get("headers", {})
    if not (
        isinstance(name, str)
        and ID.fullmatch(name)
        and isinstance(method, str)
        and isinstance(path, str)
        and allowed(method, path)
        and isinstance(kind, str)
        and _VALUE.fullmatch(kind)
        and len(kind) <= 128
        and type(length) is int
        and 0 <= length <= settings.MAX_PUT
        and (sha is None or (isinstance(sha, str) and SHA.fullmatch(sha)))
        and isinstance(headers, dict)
    ):
        return None
    return Call(name, method, path, kind, length, sha, said_headers(headers))


@dataclass
class Said:
    """The program's answer, or with 599 that there is none to send."""

    status: int = 599
    type: str = ""
    size: int = 0
    headers: dict[str, str] = field(default_factory=dict)


def forward(
    address: tuple[str, int],
    token: str,
    call: Call,
    body: Path | None,
    answer: Path,
    over: Callable[[], bool],
) -> Said:
    headers = {"Authorization": f"Bearer {token}", **call.headers}
    if call.type:
        headers["Content-Type"] = call.type
    if call.method != "GET":
        headers["Content-Length"] = str(call.length)
    try:
        reply = exchange(
            lambda: HTTPConnection(*address, timeout=settings.PROGRAM_TIMEOUT),
            call.method,
            call.path,
            headers,
            slice_of(body, 0, call.length) if body else None,
            limit=settings.PIECE * settings.PIECES,
            sink=answer,
            over=over,
            patient=True,
        )
    except (OSError, HTTPException, Refused):
        return Said()
    named = {name.lower(): value for name, value in reply.headers.items()}
    # A status without a body that announces one is no answer either.
    bare = reply.status in (204, 205, 304)
    if not 200 <= reply.status <= 599 or (bare and named.get("content-length", "0") != "0"):
        return Said()
    kind = named.get("content-type", "")
    if len(kind) > 128 or not _VALUE.fullmatch(kind):
        kind = ""
    return Said(reply.status, kind, reply.size, said_headers(reply.headers))
