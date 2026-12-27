"""Sign in to Watch for one authorized run using isolated in-memory pipes."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

from .planning import LiveBarnError, Step
from .transport import Session

_CODE = re.compile(r"[!-~]{8,4096}")


def _refused(step: Step) -> LiveBarnError:
    # Only at the step "password" did LiveBarn say no. The app then waits until the next day.
    words = {"password": "sign_in_refused", "unanswered": "sign_in_unanswered"}
    error = LiveBarnError(words.get(step, "unauthorized"))
    error.step = step
    return error


def _code(email: str, password: str, cookies: list[tuple[str, str]]) -> str:
    """The browser fills in the form and hands back the one-use code. It never sees the key."""
    env = {k: os.environ[k] for k in ("PATH", "HOME", "HONE_BROWSER_PATH", "TMPDIR") if k in os.environ}
    try:
        login = subprocess.run(
            ["node", str(Path(__file__).with_name("session-cli.mjs"))],
            input=json.dumps([email, password, cookies]),
            text=True,
            env=env,
            timeout=115,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
    except subprocess.TimeoutExpired:
        # The password may have gone out.
        raise _refused("unanswered") from None
    except (OSError, subprocess.SubprocessError, UnicodeError):
        raise _refused("sign_in_page") from None
    # Only fixed words are read here; other output may name the account.
    words = login.stderr.splitlines()
    if "sign_in_browser_without_sandbox" in words:
        print("sign_in_browser_without_sandbox", file=sys.stderr)
    if login.returncode or not _CODE.fullmatch(login.stdout):
        step: Step = "sign_in_page"
        if "password" in words:
            step = "password"
        elif "unanswered" in words:
            step = "unanswered"
        raise _refused(step)
    return login.stdout


def sign_in(email: str, password: str) -> Session:
    """One attempt. A refusal at any step ends it and names the step, never the reason."""
    if not isinstance(email, str) or not isinstance(password, str) or not email or not password:
        raise LiveBarnError("unauthorized")
    session = Session()
    try:
        cookies = session.begin()
    except LiveBarnError:
        raise _refused("sign_in_page") from None
    code = _code(email, password, cookies)
    try:
        session.exchange(code)
    except LiveBarnError:
        raise _refused("token") from None
    return session
