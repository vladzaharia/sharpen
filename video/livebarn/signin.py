"""Sign in to Watch for one authorized run using isolated in-memory pipes."""
import os
import json
import subprocess
from pathlib import Path

from .planning import LiveBarnError


def sign_in(email: str, password: str) -> str:
    if not isinstance(email,str) or not isinstance(password,str) or not email or not password:
        raise LiveBarnError("unauthorized")
    env = {k:os.environ[k] for k in ("PATH","HOME","HONE_BROWSER_PATH","TMPDIR") if k in os.environ}
    try:
        login = subprocess.run(
            ["node", str(Path(__file__).with_name("session-cli.mjs"))],
            input=json.dumps([email,password]),
            text=True, env=env, timeout=115,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
        )
        token = login.stdout
        if not 16<=len(token)<=32768 or not token.isascii() or not token.isprintable() or " " in token:
            raise LiveBarnError("unauthorized")
        return token
    except (OSError,subprocess.SubprocessError,UnicodeError):
        raise LiveBarnError("unauthorized") from None
