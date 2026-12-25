"""The lab's index and bucket, over one host with one credential from the keychain."""

from __future__ import annotations

import hashlib
import http.client
import json
import secrets
import subprocess
from pathlib import Path

HOST = "hone-lab.sharpen.here"
SERVICE = "sharpen-hone-lab"
PART = 64 * 1024**2
MAX_ANSWER = 16 * 1024**2
TRIES = 3


class Unreachable(Exception):
    """The index does not answer, so nothing may be saved, read or copied."""


class LabError(Exception):
    """A fixed word from the lab."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def read_key() -> str | None:
    found = subprocess.run(
        ["/usr/bin/security", "find-generic-password", "-s", SERVICE, "-a", "lab", "-w"],
        capture_output=True,
        text=True,
        timeout=60,
    )
    return found.stdout.strip() if found.returncode == 0 else None


def make_key() -> None:
    """A new credential, kept only in the keychain and never shown or put on a command line."""
    key = secrets.token_urlsafe(32)
    subprocess.run(
        ["/usr/bin/security", "-i"],
        input=f'add-generic-password -U -s {SERVICE} -a lab -w "{key}"\n',
        capture_output=True,
        text=True,
        timeout=60,
    )
    if read_key() != key:
        raise OSError("The keychain did not keep the credential.")


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class Lab:
    def __init__(self, key: str, connect=None):
        self._key = key
        self._connect = connect or (
            lambda: http.client.HTTPSConnection(HOST, timeout=600)
        )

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
        for left in reversed(range(TRIES)):
            try:
                return self._request(method, path, body)
            except Unreachable:
                if not left:
                    raise

    def call(self, action: str, **body: object):
        return self._request("POST", f"/{action}", json.dumps(body).encode())

    def put(self, film: str, kind: str, path: Path) -> dict:
        """List a file, send it in parts, and have the lab read it back against its hash."""
        listed = self.call(
            "file",
            film=film,
            kind=kind,
            place="bucket",
            bytes=path.stat().st_size,
            sha256=digest(path),
        )
        file = listed["file"]
        parts = []
        with path.open("rb") as source:
            while chunk := source.read(PART):
                number = len(parts) + 1
                part = self._again("PUT", f"/part/{film}/{file}/{number}", chunk)
                parts.append({"partNumber": number, "etag": part["etag"]})
        done = json.dumps({"film": film, "file": file, "parts": parts}).encode()
        return self._again("POST", "/finish", done)

    def open(self, film: str, file: str, reason: str, path: Path) -> None:
        """Read one file. The lab writes down when and why."""
        body = json.dumps({"film": film, "file": file, "reason": reason}).encode()
        with path.open("xb") as target:
            self._request("POST", "/open", body, keep=target.write)
