"""The lab's index and bucket, over one host with one credential from the keychain."""

from __future__ import annotations

import hashlib
import http.client
import json
import secrets
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

HOST = "hone-lab.sharpen.here"
SERVICE = "sharpen-hone-lab"
PART = 64 * 1024**2
MAX_ANSWER = 16 * 1024**2
# Seconds before each further try: about eight minutes without a connection lose nothing.
WAITS = (5, 15, 30, 60, 120, 240)
# With these answers an upload is over, and a new one can take its place.
OVER = ("not_joined", "bad_copy", "wrong_state", "not_found")


class Unreachable(Exception):
    """The index does not answer, so nothing may be saved, read or copied."""


class LabError(Exception):
    """A fixed word from the lab."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _keychain(action: str, *options: str, **also) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            ["/usr/bin/security", action, *options], capture_output=True, text=True, timeout=300, **also
        )
    except subprocess.TimeoutExpired:
        raise OSError("macOS got no answer about the credential.") from None


def has_key() -> bool:
    """Only whether there is one. macOS does not ask for that."""
    return _keychain("find-generic-password", "-s", SERVICE, "-a", "lab").returncode == 0


def read_key() -> str | None:
    """macOS asks the owner each time."""
    found = _keychain("find-generic-password", "-s", SERVICE, "-a", "lab", "-w")
    return found.stdout.strip() if found.returncode == 0 else None


def make_key() -> None:
    """A new credential, kept only in the keychain and never shown or put on a command line."""
    key = secrets.token_urlsafe(32)
    # Changing an item keeps the programs it trusts, so an earlier one goes first.
    if has_key():
        _keychain("delete-generic-password", "-s", SERVICE, "-a", "lab")
    # -T "" trusts no program, not even this one: macOS asks the owner at every use.
    _keychain("-i", input=f'add-generic-password -s {SERVICE} -a lab -T "" -w "{key}"\n')
    if read_key() != key:
        raise OSError("The keychain did not keep the credential.")


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class Lab:
    def __init__(self, key: str, connect=None, wait=time.sleep):
        self._key = key
        self._wait = wait
        self._connect = connect or (lambda: http.client.HTTPSConnection(HOST, timeout=600))

    def _request(self, method: str, path: str, body: bytes, keep=None):
        """One request. `keep` takes the answer's bytes when they are a file."""
        connection = self._connect()
        try:
            connection.request(
                method,
                path,
                body=body,
                headers={"Authorization": f"Bearer {self._key}"},
            )
            reply = connection.getresponse()
            if reply.status == 200 and keep is not None:
                while chunk := reply.read(1024**2):
                    keep(chunk)
                return None
            answer = reply.read(MAX_ANSWER + 1)
            if reply.status == 401:
                raise LabError("wrong_credential")
            # The lab or its bucket failed. That may pass, like a lost connection.
            if reply.status >= 500:
                raise Unreachable
            data = json.loads(answer)
        except (OSError, http.client.HTTPException, ValueError):
            raise Unreachable from None
        finally:
            connection.close()
        if reply.status != 200:
            code = data.get("error") if isinstance(data, dict) else None
            raise LabError(code if isinstance(code, str) and code.isidentifier() else "failed")
        return data

    def _again(self, method: str, path: str, body: bytes):
        """For requests that do the same when they arrive twice."""
        for wait in WAITS:
            try:
                return self._request(method, path, body)
            except Unreachable:
                self._wait(wait)
        return self._request(method, path, body)

    def call(self, action: str, **body: object):
        return self._request("POST", f"/{action}", json.dumps(body).encode())

    def put(self, film: str, kind: str, path: Path, sent: dict, keep: Callable[[], None]) -> dict:
        """List a file, send it in parts, and have the lab read it back against its hash.

        `sent` says how far an earlier try came, and `keep` writes it down after every part."""
        try:
            return self._put(film, kind, path, sent, keep)
        except LabError as error:
            if error.code not in OVER:
                raise
        sent.clear()
        return self._put(film, kind, path, sent, keep)

    def _put(self, film: str, kind: str, path: Path, sent: dict, keep: Callable[[], None]) -> dict:
        if not sent:
            facts = {"film": film, "kind": kind, "place": "bucket"}
            facts |= {"bytes": path.stat().st_size, "sha256": digest(path)}
            sent.update(file=self._again("POST", "/file", json.dumps(facts).encode())["file"], parts=[])
            keep()
        parts = sent["parts"]
        with path.open("rb") as source:
            source.seek(len(parts) * PART)
            while chunk := source.read(PART):
                number = len(parts) + 1
                part = self._again("PUT", f"/part/{film}/{sent['file']}/{number}", chunk)
                parts.append({"partNumber": number, "etag": part["etag"]})
                keep()
        done = json.dumps({"film": film, "file": sent["file"], "parts": parts}).encode()
        return self._again("POST", "/finish", done)

    def open(self, film: str, file: str, reason: str, purpose: str, path: Path) -> None:
        """Read one file. The lab writes down when and why."""
        body = json.dumps({"film": film, "file": file, "reason": reason, "purpose": purpose}).encode()
        with path.open("xb") as target:
            self._request("POST", "/open", body, keep=target.write)
