"""One request at a time, to the app or to the film program. No redirect is ever followed."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from http.client import HTTPConnection, HTTPException, HTTPResponse, HTTPSConnection
from pathlib import Path
from typing import BinaryIO, cast

from . import settings

CHUNK = 256 * 1024

Body = bytes | Callable[[], BinaryIO] | None
Connect = Callable[[], HTTPConnection]


class Refused(Exception):
    """An answer larger than it may be."""


class Gone(Exception):
    """Nobody waits for this any more."""


@dataclass
class Reply:
    status: int
    headers: dict[str, str]
    data: bytes = b""
    size: int = 0


def app() -> HTTPConnection:
    return HTTPSConnection(settings.HOST, timeout=settings.APP_TIMEOUT)


def exchange(
    connect: Connect,
    method: str,
    path: str,
    headers: Mapping[str, str],
    body: Body = None,
    *,
    limit: int = settings.MAX_JSON,
    sink: Path | None = None,
) -> Reply:
    """One request and its whole answer. Raises OSError or HTTPException when it breaks off."""
    connection = connect()
    source = body() if callable(body) else body
    try:
        connection.request(method, path, body=source, headers=dict(headers))
        response = connection.getresponse()
        named = dict(response.getheaders())
        data, size = _read(response, limit, sink if response.status < 300 else None)
        return Reply(response.status, named, data, size)
    finally:
        if source is not None and not isinstance(source, bytes):
            source.close()
        connection.close()


def _read(response: HTTPResponse, limit: int, sink: Path | None) -> tuple[bytes, int]:
    if response.length is not None and response.length > limit:
        raise Refused
    parts: list[bytes] = []
    size = 0
    file = sink.open("wb") if sink else None
    try:
        while chunk := response.read(CHUNK):
            size += len(chunk)
            if size > limit:
                raise Refused
            if file:
                file.write(chunk)
            else:
                parts.append(chunk)
    finally:
        if file:
            file.close()
    # `read` with a size says nothing when the connection closes early.
    if response.length:
        raise HTTPException("broken_off")
    return b"".join(parts), size


def wait_for(tries: int) -> int:
    return settings.BACKOFF[min(tries, len(settings.BACKOFF) - 1)]


class Link:
    """The app, asked again after 5xx or no connection until somebody gives up."""

    def __init__(self, sleep: Callable[[float], None], connect: Connect = app):
        self.sleep = sleep
        self.connect = connect

    def once(
        self,
        method: str,
        path: str,
        headers: Mapping[str, str],
        body: Body = None,
        *,
        limit: int = settings.MAX_JSON,
        sink: Path | None = None,
    ) -> Reply | None:
        try:
            reply = exchange(
                self.connect,
                method,
                path,
                {"Host": settings.HOST, **headers},
                body,
                limit=limit,
                sink=sink,
            )
        except (OSError, HTTPException):
            return None
        return None if reply.status >= 500 else reply

    def send(
        self,
        method: str,
        path: str,
        headers: Mapping[str, str],
        body: Body = None,
        *,
        give_up: Callable[[int], bool],
        limit: int = settings.MAX_JSON,
        sink: Path | None = None,
    ) -> Reply:
        tries = 0
        while not give_up(tries):
            reply = self.once(method, path, headers, body, limit=limit, sink=sink)
            if reply:
                return reply
            self.sleep(wait_for(tries))
            tries += 1
        raise Gone


class Slice:
    """Part of a file, read as a request's body."""

    def __init__(self, path: Path, offset: int, size: int):
        self.file = path.open("rb")
        self.file.seek(offset)
        self.left = size

    def read(self, size: int = -1) -> bytes:
        data = self.file.read(self.left if size < 0 else min(size, self.left))
        self.left -= len(data)
        return data

    def close(self) -> None:
        self.file.close()


def slice_of(path: Path, offset: int, size: int) -> Callable[[], BinaryIO]:
    return lambda: cast(BinaryIO, Slice(path, offset, size))
