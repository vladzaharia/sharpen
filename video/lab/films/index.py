"""The lab's index and bucket, over one host. Each run has its own key, and none lasts."""

from __future__ import annotations

import contextlib
import hashlib
import http.client
import json
import secrets
import signal
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from pathlib import Path

HOST = "hone-lab.sharpen.here"
SERVICE = "sharpen-hone-lab"
PART = 64 * 1024**2
MAX_ANSWER = 16 * 1024**2
# Seconds before each further try: about eight minutes without a connection lose nothing.
WAITS = (5, 15, 30, 60, 120, 240)
# The same for all that is no upload.
PAUSES = (5, 15, 30)
# With these answers an upload is over, and a new one can take its place.
OVER = ("not_joined", "bad_copy", "wrong_state", "not_found")
# A new key is not everywhere at once. For this many seconds a 401 may come from a place that has the old one.
SWITCH = 120
# So often in a row the new key is taken and a made-up one refused, before anything is asked with it.
IN_A_ROW = 5
# Seconds the store has for that at most.
PROOF = 300
# Ctrl-C, kill, and a closed terminal. None of them may keep a key alive.
STOPS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)


class Unreachable(Exception):
    """The index does not answer, so nothing may be saved, read or copied."""


class LabError(Exception):
    """A fixed word from the lab."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class NoKey(Exception):
    """One sentence for the owner."""


def _cf(cf: str, *words: str, **also) -> subprocess.CompletedProcess:
    """What cf prints is kept from the screen. In a session of its own Ctrl-C does not reach it."""
    # cf reads the .env and the config of the folder it starts in. Only root can put one in "/".
    command = [cf, *words]
    return subprocess.run(
        command, check=False, capture_output=True, text=True, timeout=120, cwd="/", start_new_session=True, **also
    )


def _logged_out(cf: str) -> bool:
    try:
        who = json.loads(_cf(cf, "auth", "whoami", "--json", stdin=subprocess.DEVNULL).stdout)
    except (OSError, subprocess.SubprocessError, ValueError):
        return False
    return isinstance(who, dict) and False in (who.get("authenticated"), who.get("tokenValid"))


def set_key(cf: str, key: str) -> None:
    """Gives the store this key and changes nothing else. The key goes to cf on stdin."""
    words = ("workers", "secrets", "update", "LAB_KEY", "--worker", SERVICE, "--type", "secret_text")
    try:
        done = _cf(cf, *words, input=key)
    except (OSError, subprocess.SubprocessError, ValueError):
        raise NoKey("cf did not run to its end.") from None
    if done.returncode == 0:
        return
    if _logged_out(cf):
        raise NoKey("The cf login has run out. Run npx cf auth login, then start again.")
    raise NoKey("cf did not change the store's key.")


@contextlib.contextmanager
def one_key(give: Callable[[str], None], make_lab: Callable[[str], Lab], say) -> Iterator[Lab]:
    """The store with a key made for this run. At the end it gets another one, which nobody keeps."""
    try:
        key = secrets.token_urlsafe(32)
        give(key)
        lab = make_lab(key)
        lab.prove(make_lab(secrets.token_urlsafe(32)))
        yield lab
    finally:
        running = sys.exception()
        # A second Ctrl-C or kill must not end this half way.
        before = {stop: signal.signal(stop, signal.SIG_IGN) for stop in STOPS}
        try:
            give(secrets.token_urlsafe(32))
        except NoKey as error:
            said = f"{error} The key of this run was not replaced; the next run replaces it."
            if running is None:
                raise NoKey(said) from None
            say(said)
        finally:
            for stop, handler in before.items():
                signal.signal(stop, handler)


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class Lab:
    def __init__(self, key: str, connect=None, wait=time.sleep, clock=time.monotonic):
        self._key = key
        self.wait = wait
        self._clock = clock
        # Until then a 401 is asked again.
        self._switching = float("-inf")
        self._connect = connect or (lambda: http.client.HTTPSConnection(HOST, timeout=600))

    def _takes(self) -> bool:
        """Whether the store takes this key."""
        try:
            self.call("status")
        except LabError as error:
            if error.code != "wrong_credential":
                raise
            return False
        return True

    def prove(self, other: Lab) -> None:
        """Waits until the store takes this key and refuses the other one, several times in a row."""
        start = self._clock()
        good = 0
        while True:
            try:
                taken = self._takes()
                good = good + 1 if taken and not other._takes() else 0
            except Unreachable:
                taken, good = None, 0
            if good == IN_A_ROW:
                break
            late = self._clock() - start
            if late >= PROOF or (taken is False and late >= SWITCH):
                if taken is None:
                    raise Unreachable
                raise NoKey("The store did not answer to the new key as it should. Nothing was done.")
            self.wait(1)
        self._switching = start + SWITCH

    def _request(self, method: str, path: str, body: bytes, keep=None):
        """A request the store answered with 401 did nothing, so it can be asked again."""
        while True:
            try:
                return self._once(method, path, body, keep)
            except LabError as error:
                if error.code != "wrong_credential" or self._clock() >= self._switching:
                    raise
                self.wait(1)

    def _once(self, method: str, path: str, body: bytes, keep):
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

    def again(self, ask: Callable, lost: type[Exception] = Unreachable, waits: tuple = PAUSES):
        """For what does the same when it is asked twice."""
        for wait in waits:
            try:
                return ask()
            except lost:
                self.wait(wait)
        return ask()

    def _again(self, method: str, path: str, body: bytes):
        return self.again(lambda: self._request(method, path, body), waits=WAITS)

    def call(self, action: str, **body: object):
        return self._request("POST", f"/{action}", json.dumps(body).encode())

    def put(
        self, film: str, kind: str, path: Path, sent: dict, keep: Callable[[], None], offset: float = 0
    ) -> dict:
        """List a file, send it in parts, and have the lab read it back against its hash.

        `sent` says how far an earlier try came, and `keep` writes it down after every part.
        `offset` is how far into the game a film's first picture is, in seconds."""
        try:
            return self._put(film, kind, path, sent, keep, offset)
        except LabError as error:
            if error.code not in OVER:
                raise
        sent.clear()
        return self._put(film, kind, path, sent, keep, offset)

    def _put(
        self, film: str, kind: str, path: Path, sent: dict, keep: Callable[[], None], offset: float
    ) -> dict:
        if not sent:
            facts = {"film": film, "kind": kind, "place": "bucket"}
            facts |= {"bytes": path.stat().st_size, "sha256": digest(path)}
            if offset:
                facts["offset"] = offset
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
