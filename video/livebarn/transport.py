"""Small HTTPS transport that never repeats a charge. Only the API ever receives a token or proof."""

from __future__ import annotations

import hashlib
import http.client
import json
import re
import time
from base64 import urlsafe_b64encode
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass
from email.message import Message
from typing import BinaryIO
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.hashes import SHA256

from .planning import LiveBarnError

API_HOST = "prod-watch-oktaapi.livebarn.com"
API_BASE = "/api/v2.0.0"
RETURN = "https://watch.livebarn.com/authorize"
# The one place LiveBarn hands its files out from, its own bucket. Never a whole shared domain.
FILE_HOST = "livebarn-prod-vod-media.s3.amazonaws.com"
# What a file may be called. The last is what the bucket says. What it is, its first bytes and
# ffprobe say.
_TYPES = {
    "video/mp4",
    "application/mp4",
    "application/octet-stream",
    "application/force-download",
}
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
_TOKEN = re.compile(r"[a-zA-Z0-9._~+/-]{16,16384}={0,2}")
_NONCE = re.compile(r"[!#-\[\]-~]{1,512}")
_COOKIE = re.compile(r"([A-Za-z0-9_-]{1,64})=([!#-+\--:<-\[\]-~]{1,4096})(?:;|$)")


@dataclass(frozen=True, slots=True)
class Limits:
    """What one caller may fetch. These are the review's; another caller states its own."""

    file_bytes: int = 2 * 1024**3
    total_bytes: int = 8 * 1024**3
    # The whole time for one file. Without it, only 20 seconds without a byte end the transfer.
    file_seconds: int | None = 600
    # Seconds before each further read of a file that is paid for. A charge is never repeated.
    waits: tuple[int, ...] = ()
    # The whole time for all tries at one paid file and the waits between them, in place of file_seconds.
    paid_seconds: int | None = None


class _NonceAsked(LiveBarnError):
    """The API wants its own nonce in the proof. Unhandled, it is a plain refusal."""

    def __init__(self, nonce: str):
        super().__init__("unauthorized")
        self.nonce = nonce


def _length(response: http.client.HTTPResponse, limit: int) -> int | None:
    value = response.getheader("Content-Length")
    if value is None:
        return None
    if not re.fullmatch(r"[0-9]{1,12}", value) or response.getheader("Transfer-Encoding"):
        raise LiveBarnError("invalid_response")
    if int(value) > limit:
        raise LiveBarnError("too_large")
    return int(value)


def _chunks(
    response: http.client.HTTPResponse, limit: int, seconds: int | None
) -> Iterator[bytes]:
    deadline = None if seconds is None else time.monotonic() + seconds
    size = 0
    while chunk := response.read1(min(256 * 1024, limit - size + 1)):
        size += len(chunk)
        if size > limit:
            raise LiveBarnError("too_large")
        if deadline is not None and time.monotonic() > deadline:
            raise LiveBarnError("unavailable")
        yield chunk


@contextmanager
def _open(
    method: str, host: str, path: str, headers: dict[str, str], body: bytes | None = None
) -> Iterator[http.client.HTTPResponse]:
    # HTTPSConnection uses certificate verification, no ambient cookies or proxies,
    # no transparent redirection, and no retry after an uncertain PUT.
    try:
        with closing(http.client.HTTPSConnection(host, timeout=20)) as connection:
            connection.set_debuglevel(0)
            connection.request(method, path, body=body, headers=headers)
            with connection.getresponse() as response:
                status = response.status
                if status == 401:
                    nonce = response.getheader("DPoP-Nonce", "")
                    asked = "use_dpop_nonce" in response.getheader("WWW-Authenticate", "")
                    if asked and _NONCE.fullmatch(nonce):
                        raise _NonceAsked(nonce)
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


def _json(
    method: str,
    path: str,
    headers: dict[str, str],
    limit: int,
    form: dict[str, str] | None = None,
) -> tuple[object, Message]:
    headers = {"Accept": "application/json", **headers}
    body = urlencode(form).encode() if form is not None else None
    with _open(method, API_HOST, path, headers, body) as response:
        expected = _length(response, limit)
        raw = b"".join(_chunks(response, limit, 30))
        if expected is not None and len(raw) != expected:
            raise LiveBarnError("incomplete")
        if method == "PUT" and not raw:
            return None, response.headers
        if response.headers.get_content_type() != "application/json":
            raise LiveBarnError("invalid_response")
    try:
        return json.loads(raw), response.headers
    except (ValueError, UnicodeError, RecursionError):
        raise LiveBarnError("invalid_response") from None


def _b64(raw: bytes) -> str:
    return urlsafe_b64encode(raw).rstrip(b"=").decode()


class Session:
    """One sign-in: a key made here and held only in memory, and the token issued to it."""

    def __init__(self) -> None:
        self._key = ec.generate_private_key(ec.SECP256R1())
        self._token = ""
        self._nonce = ""
        self._drift = 0.0

    @property
    def signed_in(self) -> bool:
        return bool(self._token)

    def reveals(self, text: str) -> bool:
        return self._token in text

    def _proof(self, method: str, path: str) -> str:
        """RFC 9449: one signature for one request."""
        point = self._key.public_key().public_numbers()
        header = {
            "typ": "dpop+jwt",
            "alg": "ES256",
            "jwk": {
                "kty": "EC",
                "crv": "P-256",
                "x": _b64(point.x.to_bytes(32)),
                "y": _b64(point.y.to_bytes(32)),
            },
        }
        claims: dict[str, object] = {
            "htm": method,
            "htu": f"https://{API_HOST}{path.partition('?')[0]}",
            "iat": int(time.time() + self._drift),
            "jti": str(uuid4()),
        }
        if self._token:
            claims["ath"] = _b64(hashlib.sha256(self._token.encode()).digest())
        if self._nonce:
            claims["nonce"] = self._nonce
        signed = ".".join(_b64(json.dumps(part).encode()) for part in (header, claims))
        r, s = decode_dss_signature(self._key.sign(signed.encode(), ec.ECDSA(SHA256())))
        return f"{signed}.{_b64(r.to_bytes(32) + s.to_bytes(32))}"

    def _send(
        self, method: str, path: str, limit: int, form: dict[str, str] | None = None
    ) -> tuple[object, Message]:
        headers = {"DPoP": self._proof(method, path)}
        if form is not None:
            # The web app is a public client. Its published script sends this
            # unfilled placeholder, so there is no client secret to hold.
            headers["Authorization"] = "Basic {{LBW_OAUTH_BASIC_TOKEN}}"
            headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8"
        elif self._token:
            headers["Authorization"] = f"Bearer {self._token}"
        data, answer = _json(method, path, headers, limit, form)
        self._remember(answer.get("DPoP-Nonce", ""))
        return data, answer

    def _remember(self, nonce: str) -> None:
        if _NONCE.fullmatch(nonce):
            self._nonce = nonce

    def read(self, path: str, limit: int) -> tuple[object, Message]:
        """A read may be repeated once, with the nonce the API asks for. Nothing else may."""
        try:
            return self._send("GET", path, limit)
        except _NonceAsked as asked:
            self._remember(asked.nonce)
        return self._send("GET", path, limit)

    def charge(self, path: str, limit: int) -> object:
        return self._send("PUT", path, limit)[0]

    def begin(self) -> list[tuple[str, str]]:
        """Tie the coming sign-in to this key. Return the cookies its form page needs."""
        query = urlencode({"redirect_uri": RETURN, "prompt": "login"})
        data, answer = self.read(f"/oauth/auth/start?{query}", 64 * 1024)
        cookies = [
            (match[1], match[2])
            for value in answer.get_all("Set-Cookie", [])
            if (match := _COOKIE.match(value))
        ]
        if not 0 < len(cookies) <= 8:
            raise LiveBarnError("invalid_response")
        # A proof carries the time. Follow their clock when ours is a little off.
        clock = data.get("server_time") if isinstance(data, dict) else None
        if type(clock) is int and 0 < clock < 1e14:
            drift = clock / 1000 - time.time()
            self._drift = drift if 1 < abs(drift) < 300 else 0.0
        return cookies

    def exchange(self, code: str) -> None:
        """Trade the one-use code for a token bound to this key. Never repeated."""
        form = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": RETURN,
            "device_id": str(uuid4()),
        }
        data, _ = self._send("POST", "/oauth2/token", 64 * 1024, form)
        answer = data if isinstance(data, dict) else {}
        token, kind = answer.get("access_token"), answer.get("token_type")
        if (
            not isinstance(token, str)
            or not _TOKEN.fullmatch(token)
            or not isinstance(kind, str)
            or kind.casefold() not in ("bearer", "dpop")
        ):
            raise LiveBarnError("unauthorized")
        self._token = token


class Transport:
    def __init__(self, session: Session):
        if not isinstance(session, Session) or not session.signed_in:
            raise LiveBarnError("unauthorized")
        self._session = session

    def api(self, path: str, *, charge: bool = False) -> object:
        if self._session.reveals(path):
            raise LiveBarnError("unsafe_url")
        if charge:
            data = self._session.charge(API_BASE + path, 1024**2)
            if data is None:
                return None
        elif path == "/staticdata/venues":
            # Public data, read without the token or a signature.
            data, _ = _json("GET", API_BASE + path, {}, 16 * 1024**2)
        else:
            data, _ = self._session.read(API_BASE + path, 1024**2)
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
            fields = parse_qsl(parsed.query, keep_blank_values=True, max_num_fields=64)
        except ValueError:
            raise LiveBarnError("unsafe_url") from None
        if (
            parsed.scheme != "https"
            or parsed.netloc not in (FILE_HOST, FILE_HOST + ":443")
            or parsed.fragment
            or not parsed.path.startswith("/")
            or parsed.path.startswith("//")
            or any(re.sub("[-_]", "", k.casefold()) in _CREDENTIALS for k, _ in fields)
            or self._session.reveals(unquote(url))
        ):
            raise LiveBarnError("unsafe_url")
        route = unquote(parsed.path).casefold()
        if "amlst:" in route or route.endswith((".m3u8", ".m3u", ".mpd", ".ts", ".m4s")):
            raise LiveBarnError("unsupported")
        # The link names the type the file will come as. One we refuse is refused before it is paid.
        if any(k.casefold() == "response-content-type" and v not in _TYPES for k, v in fields):
            raise LiveBarnError("unsupported")
        return FILE_HOST, parsed.path + ("?" + parsed.query if parsed.query else "")

    @staticmethod
    def save(
        link: tuple[str, str], target: BinaryIO, remaining: int, limits: Limits
    ) -> tuple[int, str]:
        limit = min(remaining, limits.file_bytes)
        digest = hashlib.sha256()
        size = 0
        prefix = bytearray()
        with _open("GET", *link, {"Accept": "video/mp4, application/octet-stream"}) as response:
            if response.headers.get_content_type() not in _TYPES:
                raise LiveBarnError("unsupported")
            length = _length(response, limit)
            if not length or response.getheader("Content-Range"):
                raise LiveBarnError("incomplete")
            for chunk in _chunks(response, limit, limits.file_seconds):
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
