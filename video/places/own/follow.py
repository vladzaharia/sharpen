"""Has this machine install each new release by itself, once it is checked. Root's, by launchd.

Whatever the app names, it alone changes nothing here. A release is installed when it is the live
one, newer on `main`, made of commits signed by the pinned key and of clean merges, and when its
checks passed. Anything else than a clear yes leaves the machine as it is.

It runs while the folder it was started from is exchanged: all it needs is loaded at the start.
"""

from __future__ import annotations

import json
import os
import re
import resource
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# Tests give a made-up root and stand-ins on PATH. Root never takes either.
ROOT = os.environ.get("HONE_ROOT", "")
if ROOT and os.getuid() == 0:
    raise SystemExit("A made-up root is refused for root.")

HEALTH = "https://sharpen.here/health"
REPOSITORY = "https://github.com/vladzaharia/sharpen.git"
# By its file: a run by hand puts an older commit back and is listed under the newest one.
WORKFLOW = ".github/workflows/deploy.yml"
RUNS = "https://api.github.com/repos/vladzaharia/sharpen/actions/workflows/deploy.yml/runs"
BRANCH = "main"
MAIN = f"refs/heads/{BRANCH}"

PROGRAMS = "/opt/hone"
LIVE = f"{PROGRAMS}/live"
RECORD = f"{PROGRAMS}/record"
FOLLOW = f"{PROGRAMS}/kept/follow"
SIGNERS = f"{FOLLOW}/signers"

# What `fetch_code` in `setup.sh` packs. A release that changes none of it is not for this machine.
PACKED = (
    "video/places",
    "video/vision",
    "video/livebarn",
    "video/processor",
    "video/reviewer",
    "src/team/coaching/topics.json",
    "video/teach",
)
COMMIT = re.compile(r"[0-9a-f]{40}")
HEALTH_ROOM = 4 * 1024
RUNS_ROOM = 1024 * 1024
ASK_LIMIT = 20
GIT_LIMIT = 300
FETCH_LIMIT = 1800
FILE_ROOM = 2 * 10**9  # No file of git's grows past this, whatever the repository was made into.
# A signed commit this much older than the installed one is one we gave up.
OLDEST = 30 * 24 * 3600
SAMPLES = 50  # Merges looked through for one the pin holds for.

LATER = 75
NOT_OURS = 3


class Later(Exception):
    """No clear yes. Nothing changes, and it is asked again."""


class Rubbish(Later):
    """An answer came, and it is not what it has to be."""


class NotOurs(Exception):
    """A commit that is neither signed by the pinned key nor a clean merge."""


def at(path: str) -> Path:
    return Path(ROOT + path)


def clean() -> dict[str, str]:
    """All of the environment that a program started here gets."""
    if not ROOT:
        return {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL": "C"}
    kept = ("PATH", "HONE_ROOT", "HONE_REPO", "HONE_BRANCH", "STAND_IN")
    return {"LC_ALL": "C", **{name: os.environ[name] for name in kept if name in os.environ}}


def asked(address: str, room: int) -> object:
    """The JSON at an address of ours. Never more of it than `room`, and never from elsewhere."""
    words = ["curl", "-q", "--silent", "--fail", "--proto", "=https", "--max-redirs", "0"]
    words += ["--max-time", str(ASK_LIMIT), address]
    with subprocess.Popen(
        words, env=clean(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE
    ) as asking:
        assert asking.stdout
        said = asking.stdout.read(room + 1)
        if len(said) > room:
            asking.kill()
            raise Rubbish(f"too long an answer: {address}")
    if asking.returncode:
        raise Later(f"no answer: {address}")
    try:
        return json.loads(said)
    except (ValueError, RecursionError):
        raise Rubbish(f"not an answer: {address}") from None


def named() -> str:
    """The commit the app says is live. A hint, never a proof."""
    said = asked(HEALTH, HEALTH_ROOM)
    commit = said.get("commit") if isinstance(said, dict) else None
    if not isinstance(commit, str) or not COMMIT.fullmatch(commit):
        raise Rubbish("the app names no commit")
    return commit


def installed() -> str:
    try:
        commit = at(f"{LIVE}/commit").read_text().strip()
        record = at(RECORD).read_text().splitlines()
    except OSError:
        raise Later("nothing is installed") from None
    if not COMMIT.fullmatch(commit) or f"untried:{commit}" in record:
        raise Later("what is installed has not passed its trial")
    return commit


def small() -> None:
    resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_ROOM, FILE_ROOM))


def git(*words: str, signers: str = SIGNERS, limit: float = GIT_LIMIT) -> tuple[int, str]:
    """Every call of git: in root's own bare repository, with no setting of anybody else's."""
    home = at(f"{FOLLOW}/empty")
    home.mkdir(mode=0o700, exist_ok=True)
    env = clean() | {
        "HOME": str(home),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_ATTR_NOSYSTEM": "1",
        "GIT_NO_REPLACE_OBJECTS": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }
    settings = (
        "fetch.fsckObjects=true",
        "maintenance.auto=false",
        "gc.auto=0",
        # Another kind of signature than ours is never asked about.
        "gpg.program=/usr/bin/false",
        "gpg.x509.program=/usr/bin/false",
        "gpg.ssh.program=/usr/bin/ssh-keygen",
        f"gpg.ssh.allowedSignersFile={at(signers)}",
        "gpg.minTrustLevel=fully",
    )
    options = [word for setting in settings for word in ("-c", setting)]
    try:
        done = subprocess.run(
            ["git", f"--git-dir={at(FOLLOW)}/repo", *options, *words],
            env=env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=limit,
            preexec_fn=small,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise Later(f"git {words[0]} took too long") from None
    if done.returncode not in (0, 1):
        raise Later(f"git {words[0]} failed")
    return done.returncode, done.stdout


def lines(*words: str) -> list[str]:
    status, said = git(*words)
    if status:
        raise Later(f"git {words[0]} failed")
    return said.splitlines()


def line_of(tip: str) -> list[str]:
    """The commits of a line, the newest first: each one's first parent is the next."""
    return lines("rev-list", "--first-parent", tip)


def fetch() -> None:
    """Brings `main`, and nothing else, into root's repository."""
    tools = subprocess.run(
        ["xcode-select", "-p"],
        env=clean(),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        check=False,
    )
    if tools.returncode:
        raise Later("no developer tools")  # Without them `git` only asks for them at the screen.
    repo = at(f"{FOLLOW}/repo")
    address = os.environ.get("HONE_REPO", REPOSITORY) if ROOT else REPOSITORY
    try:
        if not repo.exists():
            lines("init", "-q", "--bare", "--template=")
        words = ("fetch", "-q", "--no-tags", "--no-write-fetch-head", address, f"+{MAIN}:{MAIN}")
        if git(*words, limit=FETCH_LIMIT)[0]:
            raise Later("git fetch failed")
    except Later:
        shutil.rmtree(repo, ignore_errors=True)  # A power cut may have left half a file in it.
        raise


def main_line(commit: str) -> list[str]:
    """The line of `main`, with this commit on it."""
    if at(f"{FOLLOW}/repo").exists():
        try:
            found = line_of(MAIN)
        except Later:
            found = []
        if commit in found:
            return found
    fetch()
    found = line_of(MAIN)
    if commit not in found:
        raise Later(f"not on {BRANCH}: {commit}")
    return found


def packed(commit: str) -> list[str]:
    """What this machine would get of a commit: each folder with the hash of all in it."""
    return lines("ls-tree", commit, "--", *PACKED)


def merges_cleanly(tree: str, parents: list[str]) -> bool:
    """Whether git makes exactly this tree of the two. A conflict also prints a tree, and says 1."""
    status, said = git("merge-tree", "--write-tree", *parents)
    return status == 0 and said.split("\n")[0] == tree


def signed(commit: str, signers: str) -> bool:
    return git("verify-commit", commit, signers=signers)[0] == 0


def ours(older: str, newer: str, signers: str = SIGNERS) -> None:
    """Whether every commit that came since is signed by the pinned key, or a clean merge of two."""
    since = int(lines("show", "-s", "--format=%ct", older)[0]) - OLDEST
    form = "--format=%H %ct %T %P"
    for line in lines("rev-list", "--no-commit-header", form, newer, f"^{older}"):
        commit, when, tree, *parents = line.split()
        if len(parents) == 2 and merges_cleanly(tree, parents):
            continue
        if int(when) < since or not signed(commit, signers):
            raise NotOurs(commit)


def checked(commit: str, *, over: bool = True) -> None:
    """Whether the run that put exactly this commit live has passed, by GitHub's public list."""
    said = asked(f"{RUNS}?event=push&branch={BRANCH}&head_sha={commit}&per_page=10", RUNS_ROOM)
    runs = said.get("workflow_runs") if isinstance(said, dict) else None
    wanted = {"path": WORKFLOW, "event": "push", "head_branch": BRANCH, "head_sha": commit}
    if not isinstance(runs, list) or not all(
        isinstance(run, dict) and all(run.get(name) == value for name, value in wanted.items())
        for run in runs
    ):
        raise Rubbish("GitHub lists other runs than asked for")
    passed = {"status": "completed", "conclusion": "success"}
    if over and not (
        runs and all(run.get(name) == value for run in runs for name, value in passed.items())
    ):
        raise Later(f"its checks have not passed: {commit}")


def judge(*, over: bool = True) -> str | None:
    """The release this machine has to install. None: nothing to do."""
    now = installed()
    live = named()
    if live == now:
        return None
    main_line(live)
    if packed(live) == packed(now):
        return None
    if now not in line_of(live):
        raise Later(f"not newer than what is installed: {live}")
    ours(now, live)
    checked(live, over=over)
    return live


def holds(signers: str) -> None:
    """Whether the installed commit, with all it brought to `main`, is by this key."""
    now = installed()
    main_line(now)
    ours(f"{now}^1", now, signers)


def sample() -> str:
    """The newest merge of `main` that the pin holds for."""
    merges = ("--first-parent", "--min-parents=2", f"--max-count={SAMPLES}")
    for commit in lines("rev-list", *merges, MAIN):
        try:
            ours(f"{commit}^1", commit)
        except NotOurs:
            continue
        return commit
    raise Rubbish("the pin holds for no merge")


def tried(followed: bool) -> str:
    """The trial of a new one of these programs, before it takes the place of the old one.

    It must name what it would do, know the pinned key and refuse another. A person may install
    what is not ours: then saying so is an answer too.
    """
    try:
        would = judge(over=False)
    except NotOurs as commit:
        if followed:
            raise
        said = f"not ours: {commit}"
    else:
        if followed and not would:
            raise Rubbish("nothing to do, in the middle of an update")
        said = f"would install {would}" if would else "nothing to do"
    main_line(installed())
    known = sample()
    with tempfile.TemporaryDirectory(dir=at(FOLLOW)) as folder:
        words = ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", f"{folder}/key"]
        subprocess.run(words, env=clean(), stdin=subprocess.DEVNULL, check=True)
        kind, key = Path(folder, "key.pub").read_text().split()[:2]
        other = Path(folder, "signers")
        other.write_text(f'hone namespaces="git" {kind} {key}\n')
        try:
            ours(f"{known}^1", known, str(other).removeprefix(ROOT))
        except NotOurs:
            return said
    raise Rubbish("another key than the pinned one was believed")


def main(words: list[str]) -> int:
    os.umask(0o022)
    try:
        match words:
            case ["holds"]:
                holds(f"{SIGNERS}.new")
            case ["try"]:
                print(tried(followed=False))
            case ["try", "followed"]:
                print(tried(followed=True))
            case _:
                return 64
    except Rubbish as why:
        print(why)
        return 1
    except Later as why:
        print(why)
        return LATER
    except NotOurs as commit:
        print(f"not ours: {commit}")
        return NOT_OURS
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
