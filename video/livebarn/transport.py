"""Small, non-retrying HTTPS transport. Only the API ever receives a bearer."""

from __future__ import annotations

import hashlib
import http.client
import json
import re
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
from typing import BinaryIO
from urllib.parse import parse_qsl, unquote, urlsplit

from .planning import LiveBarnError

API_HOST = "prod-watch-oktaapi.livebarn.com"
API_BASE = "/api/v2.0.0"
MAX_FILE = 2 * 1024**3
MAX_TOTAL = 8 * 1024**3
_HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
_CREDENTIALS = {
    "accesstoken",
    "refreshtoken",
    "idtoken",
    "authorization",
    "password",
    "username",
    "email",
    "clientsecret",
}


def _length(response: http.client.HTTPResponse, limit: int) -> int | None:
    value = response.getheader("Content-Length")
    if value is None:
        return None
    if not re.fullmatch(r"[0-9]{1,12}", value) or response.getheader("Transfer-Encoding"):
        raise LiveBarnError("invalid_response")
    if int(value) > limit:
        raise LiveBarnError("too_large")
    return int(value)


def _chunks(response: http.client.HTTPResponse, limit: int, seconds: int) -> Iterator[bytes]:
    deadline = time.monotonic() + seconds
    size = 0
    while chunk := response.read1(min(256 * 1024, limit - size + 1)):
        size += len(chunk)
        if size > limit:
            raise LiveBarnError("too_large")
        if time.monotonic() > deadline:
            raise LiveBarnError("unavailable")
        yield chunk


@contextmanager
def _open(
    method: str, host: str, path: str, headers: dict[str, str]
) -> Iterator[http.client.HTTPResponse]:
    # HTTPSConnection uses certificate verification, no ambient cookies or proxies,
    # no transparent redirection, and no retry after an uncertain PUT.
    try:
        with closing(http.client.HTTPSConnection(host, timeout=20)) as connection:
            connection.set_debuglevel(0)
            connection.request(method, path, headers=headers)
            with connection.getresponse() as response:
                status = response.status
                if status == 401:
                    raise LiveBarnError("unauthorized")
                if status in (402, 403, 451):
                    raise LiveBarnError("restricted")
                if status in (404, 410):
                    raise LiveBarnError("incomplete")
                if 300 <= status < 400:
                    raise LiveBarnError("unsafe_url")
                if status != 200 and not (method == "PUT" and status == 204):
                    raise LiveBarnError(
                        "unavailable" if status >= 500 or status == 429 else "invalid_response"
                    )
                if response.getheader("Content-Encoding", "identity") != "identity":
                    raise LiveBarnError("unsupported")
                yield response
    except (http.client.HTTPException, OSError, ValueError):
        # A URL, remote status text or response body may contain a credential.
        raise LiveBarnError("unavailable") from None


class Transport:
    def __init__(self, access_token: str, download_hosts: tuple[str, ...]):
        if not isinstance(access_token, str) or not re.fullmatch(
            r"[a-zA-Z0-9._~+/-]{1,16384}={0,2}", access_token
        ):
            raise LiveBarnError("unauthorized")
        self._token = access_token
        self._hosts = frozenset(download_hosts)

    def api(self, path: str, *, charge: bool = False) -> object:
        if self._token in path:
            raise LiveBarnError("unsafe_url")
        headers = {"Accept": "application/json"}
        if path != "/staticdata/venues":
            headers["Authorization"] = f"Bearer {self._token}"
        limit = 16 * 1024**2 if path == "/staticdata/venues" else 1024**2
        with _open("PUT" if charge else "GET", API_HOST, API_BASE + path, headers) as response:
            expected = _length(response, limit)
            raw = b"".join(_chunks(response, limit, 30))
            if expected is not None and len(raw) != expected:
                raise LiveBarnError("incomplete")
            if charge and not raw:
                return None
            if response.headers.get_content_type() != "application/json":
                raise LiveBarnError("invalid_response")
        try:
            data: object = json.loads(raw)
        except (ValueError, UnicodeError, RecursionError):
            raise LiveBarnError("invalid_response") from None
        if data is False or (
            isinstance(data, dict) and (data.get("error") or data.get("success") is False)
        ):
            raise LiveBarnError("restricted")
        return data

    def link(self, path: str) -> tuple[str, str]:
        data = self.api(path)
        url = data.get("url") if isinstance(data, dict) else None
        if (
            not isinstance(url, str)
            or len(url) > 8192
            or "\\" in url
            or not re.fullmatch(r"[!-~]+", url)
        ):
            raise LiveBarnError("unsafe_url")
        try:
            parsed = urlsplit(url)
            host = parsed.hostname or ""
            fields = parse_qsl(parsed.query, keep_blank_values=True, max_num_fields=64)
        except ValueError:
            raise LiveBarnError("unsafe_url") from None
        # External CDNs must be pinned to one hostname by the container owner.
        # Never allow a whole multi-tenant domain such as cloudfront.net.
        if (
            parsed.scheme != "https"
            or parsed.netloc.lower() not in (host, host + ":443")
            or not _HOST.fullmatch(host)
            or len(host) > 253
            or not (host.endswith(".livebarn.com") or host in self._hosts)
            or parsed.fragment
            or not parsed.path.startswith("/")
            or parsed.path.startswith("//")
            or any(re.sub("[-_]", "", k.casefold()) in _CREDENTIALS for k, _ in fields)
            or self._token in unquote(url)
        ):
            raise LiveBarnError("unsafe_url")
        route = unquote(parsed.path).casefold()
        if "amlst:" in route or route.endswith((".m3u8", ".m3u", ".mpd", ".ts", ".m4s")):
            raise LiveBarnError("unsupported")
        return host, parsed.path + ("?" + parsed.query if parsed.query else "")

    @staticmethod
    def save(link: tuple[str, str], target: BinaryIO, remaining: int) -> tuple[int, str]:
        limit = min(remaining, MAX_FILE)
        digest = hashlib.sha256()
        size = 0
        prefix = bytearray()
        with _open("GET", *link, {"Accept": "video/mp4, application/octet-stream"}) as response:
            if response.headers.get_content_type() not in {
                "video/mp4",
                "application/mp4",
                "application/octet-stream",
            }:
                raise LiveBarnError("unsupported")
            length = _length(response, limit)
            if not length or response.getheader("Content-Range"):
                raise LiveBarnError("incomplete")
            for chunk in _chunks(response, limit, 600):
                if len(prefix) < 8:
                    prefix.extend(chunk[: 8 - len(prefix)])
                    if len(prefix) == 8 and prefix[4:] != b"ftyp":
                        raise LiveBarnError("unsupported")
                try:
                    written = target.write(chunk)
                except OSError:
                    raise LiveBarnError("storage") from None
                if written != len(chunk):
                    raise LiveBarnError("storage")
                size += written
                digest.update(chunk)
            if size != length or size < 8:
                raise LiveBarnError("incomplete")
        return size, digest.hexdigest()
