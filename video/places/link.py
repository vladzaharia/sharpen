"""One request at a time, to the app or to the film program. No redirect is ever followed."""

from __future__ import annotations

import socket
import threading
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager, suppress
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


class Full(Exception):
    """The disk takes no more. Not a connection that broke: asking again only fetches it again."""


@contextmanager
def on_disk() -> Iterator[None]:
    try:
        yield
    except OSError as error:
        raise Full from error


@dataclass
class Reply:
    status: int
    headers: dict[str, str]
    data: bytes = b""
    size: int = 0


def app() -> HTTPConnection:
    return HTTPSConnection(settings.HOST, timeout=settings.APP_TIMEOUT)


class _Store(HTTPSConnection):
    """Reaching it has a short limit of its own: nothing can end a connect from outside."""

    def connect(self) -> None:
        self.timeout = settings.CONNECT_WAIT
        super().connect()
        self.timeout = settings.STORE_TIMEOUT
        self.sock.settimeout(self.timeout)


def store() -> HTTPConnection:
    return _Store(settings.STORE_HOST)


def _watch(
    sock: socket.socket,
    over: Callable[[], bool],
    done: threading.Event,
    cut: threading.Event,
) -> None:
    while not done.wait(settings.TICK):
        if over():
            cut.set()
            # The plain socket's: a TLS socket's own would pull the TLS out from under the reader.
            with suppress(OSError):
                socket.socket.shutdown(sock, socket.SHUT_RDWR)
            return


def exchange(
    connect: Connect,
    method: str,
    path: str,
    headers: Mapping[str, str],
    body: Body = None,
    *,
    limit: int = settings.MAX_JSON,
    sink: Path | None = None,
    over: Callable[[], bool] | None = None,
    patient: bool = False,
) -> Reply:
    """One request and its whole answer. Raises OSError or HTTPException when it breaks off.

    `over` ends it from outside, also while bytes drip. `patient` leaves silence to `over`.
    """
    connection = connect()
    source = body() if callable(body) else body
    done, cut = threading.Event(), threading.Event()
    try:
        if over:
            connection.connect()
            if patient:
                connection.sock.settimeout(None)
            watched = (connection.sock, over, done, cut)
            threading.Thread(target=_watch, args=watched, daemon=True).start()
        connection.request(method, path, body=source, headers=dict(headers))
        response = connection.getresponse()
        named = dict(response.getheaders())
        data, size = _read(response, limit, sink)
        if cut.is_set():
            raise HTTPException("cut_off")
        return Reply(response.status, named, data, size)
    except Exception:
        if cut.is_set():
            raise HTTPException("cut_off") from None
        raise
    finally:
        done.set()
        if source is not None and not isinstance(source, bytes):
            source.close()
        connection.close()


def _read(response: HTTPResponse, limit: int, sink: Path | None) -> tuple[bytes, int]:
    if response.length is not None and response.length > limit:
        raise Refused
    parts: list[bytes] = []
    size = 0
    with on_disk():
        file = sink.open("wb") if sink else None
    try:
        while chunk := response.read(CHUNK):
            size += len(chunk)
            if size > limit:
                raise Refused
            if file:
                with on_disk():
                    file.write(chunk)
            else:
                parts.append(chunk)
    finally:
        if file:
            with on_disk():
                file.close()
    # `read` with a size says nothing when the connection closes early.
    if response.length:
        raise HTTPException("broken_off")
    return b"".join(parts), size


def wait_for(tries: int) -> int:
    return settings.BACKOFF[min(tries, len(settings.BACKOFF) - 1)]


class Link:
    """One host, the app unless said otherwise, asked again after 5xx or no connection until somebody gives up."""

    def __init__(
        self,
        sleep: Callable[[float], None],
        connect: Connect = app,
        now: Callable[[], float] = time.monotonic,
        host: str = settings.HOST,
    ):
        self.host = host
        self.sleep = sleep
        self.connect = connect
        self.now = now

    def once(
        self,
        method: str,
        path: str,
        headers: Mapping[str, str],
        body: Body = None,
        *,
        limit: int = settings.MAX_JSON,
        sink: Path | None = None,
        over: Callable[[], bool] | None = None,
    ) -> Reply | None:
        deadline = self.now() + settings.APP_TOTAL
        try:
            reply = exchange(
                self.connect,
                method,
                path,
                {"Host": self.host, **headers},
                body,
                limit=limit,
                sink=sink,
                over=lambda: self.now() >= deadline or bool(over and over()),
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
        over: Callable[[], bool] | None = None,
        sleep: Callable[[float], None] | None = None,
    ) -> Reply:
        tries = 0
        while not give_up(tries):
            reply = self.once(method, path, headers, body, limit=limit, sink=sink, over=over)
            if reply:
                return reply
            (sleep or self.sleep)(wait_for(tries))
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
