"""Has this machine install each new release by itself, once it is checked. Root's, by launchd.

Whatever the app names, it alone changes nothing here. A release is installed when it is the live
one, newer on `main`, made of commits signed by the pinned key and of clean merges, and when its
checks passed. Anything else than a clear yes leaves the machine as it is.

It runs while the folder it was started from is exchanged: all it needs is loaded at the start.
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import resource
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO, NamedTuple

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
# One line for all to read: a word, a commit, when, how often it failed, and by what fault.
SAID = f"{FOLLOW}/said"
# When there was nothing to do or a release came in, the last time. The courier says when that is
# long ago: this holds also where nothing here can say so itself.
CLEAR = f"{FOLLOW}/clear"
SETUP = f"{FOLLOW}/programs/setup.sh"
NEXT = f"{FOLLOW}/next.sh"
UPDATING = f"{PROGRAMS}/kept/updating"
STOP = f"{PROGRAMS}/kept/stop-here/word"
LOG = "/var/log/hone-courier/follow.log"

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
OURS_LIMIT = 600  # For all the commits of a release: 4,500 took two minutes.
FILE_ROOM = 2 * 10**9  # No file of git's grows past this, whatever the repository was made into.
# A signed commit this much older than the installed one is one we gave up.
OLDEST = 30 * 24 * 3600
REPO_ROOM = 2 * 10**9  # Eight times what one fetch of all brings.
LOG_ROOM = 5 * 10**6
LOG_KEPT = 10**6
SAMPLES = 50  # Merges looked through for one the pin holds for.

MINUTE = 60
BETWEEN = 3600  # From one try to the next, whatever came of it.
TRIES = 2
# A film that is read is waited for, but never by a taken-over courier's leave.
PATIENCE = 12 * 3600
UPDATE_LIMIT = 2 * 3600
BACK_LIMIT = 600  # For an update that was broken off to put the old code back.
FETCH_ROOM = 10 * 10**9
BUILD_ROOM = 15 * 10**9
# How `update` ends when the fault is the new release's.
FAILED = 111
WALLS = "walls"
FAULTS = {110: WALLS, FAILED: "failed"}
FOREIGN = "foreign"
NO_FAULT = "none"
BEGUN = "begun"  # A try without its end: found at a start, it has failed.
WORDS = (*FAULTS.values(), FOREIGN, BEGUN, "waits", "updated")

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


def room(needed: int) -> None:
    if shutil.disk_usage(at(PROGRAMS)).free < needed:
        raise Later("too little free disk")


@contextmanager
def repository() -> Iterator[None]:
    """One at a time: an update that somebody types tries its new updater on the same one."""
    # Whoever can open a file can lock it, and hold root up: this one only root can.
    lock = os.open(at(f"{FOLLOW}/repo.lock"), os.O_RDWR | os.O_CREAT, 0o600)
    until = time.monotonic() + FETCH_LIMIT + GIT_LIMIT
    try:
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= until:
                    raise Later("the repository is in use") from None
            time.sleep(1)
        yield
    finally:
        os.close(lock)


def helper(*words: str) -> None:
    """A small program of the system's. When it fails or never ends, no release is at fault."""
    try:
        subprocess.run(
            words,
            env=clean(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            timeout=ASK_LIMIT,
            check=True,
        )
    except (OSError, subprocess.SubprocessError):
        raise Later(f"{words[0]} failed") from None


def git(*words: str, signers: str = SIGNERS, limit: float = GIT_LIMIT) -> tuple[int, bytes]:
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
        # A silent server: git's helper ends by itself, also where git was killed.
        "http.lowSpeedLimit=1",
        "http.lowSpeedTime=60",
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
            timeout=limit,
            preexec_fn=small,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise Later(f"git {words[0]} took too long") from None
    if done.returncode not in (0, 1):
        raise Later(f"git {words[0]} failed")
    return done.returncode, done.stdout


def lines(*words: str, limit: float = GIT_LIMIT) -> list[str]:
    status, said = git(*words, limit=limit)
    if status:
        raise Later(f"git {words[0]} failed")
    return said.decode(errors="replace").splitlines()


def line_of(tip: str) -> list[str]:
    """The commits of a line, the newest first: each one's first parent is the next."""
    return lines("rev-list", "--first-parent", tip)


def fetch() -> None:
    """Brings `main`, and nothing else, into root's repository."""
    helper("xcode-select", "-p")  # Without its tools `git` only asks for them at the screen.
    room(FETCH_ROOM)
    repo = at(f"{FOLLOW}/repo")
    if sum(path.lstat().st_size for path in repo.rglob("*")) > REPO_ROOM:
        shutil.rmtree(repo)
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


def merges_cleanly(tree: str, parents: list[str], limit: float) -> bool:
    """Whether git makes exactly this tree of the two. A conflict also prints a tree, and says 1."""
    status, said = git("merge-tree", "--write-tree", *parents, limit=limit)
    return status == 0 and said.split(b"\n")[0].decode() == tree


def signed(commit: str, signers: str, limit: float) -> bool:
    return git("verify-commit", commit, signers=signers, limit=limit)[0] == 0


def ours(older: str, newer: str, signers: str = SIGNERS) -> bool:
    """Refuses, unless every commit since is signed by the pinned key or a clean merge of two.

    Says whether there was a signed one: merges alone are nobody's, and prove no key.
    """
    # Anybody can have made a clean merge, with any date on it: it neither counts here, nor may it
    # hide a newer commit from git, which walks by date. A date ahead is of a clock that went wrong.
    until, now = time.monotonic() + OURS_LIMIT, time.time()

    def left() -> float:
        """Anybody can also have made any number of merges: one end for all of them."""
        seconds = until - time.monotonic()
        if seconds <= 0:
            raise Later(f"what came with it took too long: {newer}")
        return seconds

    form = ("--no-commit-header", "--no-merges", "--format=%ct")
    dates = [int(when) for when in lines("rev-list", *form, older, limit=left())]
    dates = [when for when in dates if when <= now]
    if not dates:
        raise Later("the clock is behind all there is")
    since = max(dates) - OLDEST
    proven = False
    form = ("--no-commit-header", "--format=%H %ct %T %P")
    for line in lines("rev-list", *form, newer, f"^{older}", limit=left()):
        commit, when, tree, *parents = line.split()
        if len(parents) == 2 and merges_cleanly(tree, parents, left()):
            continue
        if int(when) < since or not signed(commit, signers, left()):
            raise NotOurs(commit)
        proven = True
    return proven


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
    if not ours(f"{now}^1", now, signers):
        raise Later("what is installed brought no signed commit")


def sample() -> str:
    """The newest merge of `main` that the pin holds for."""
    merges = ("--first-parent", "--min-parents=2", f"--max-count={SAMPLES}")
    for commit in lines("rev-list", *merges, MAIN):
        try:
            if ours(f"{commit}^1", commit):
                return commit
        except NotOurs:
            continue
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
        helper("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", f"{folder}/key")
        kind, key = Path(folder, "key.pub").read_text().split()[:2]
        other = Path(folder, "signers")
        other.write_text(f'hone namespaces="git" {kind} {key}\n')
        try:
            ours(f"{known}^1", known, str(other).removeprefix(ROOT))
        except NotOurs:
            return said
    raise Rubbish("another key than the pinned one was believed")


class Said(NamedTuple):
    word: str
    commit: str
    when: int
    tries: int
    fault: str


def said_before() -> Said | None:
    try:
        word, commit, when, tries, fault = at(SAID).read_text().split()
        said = Said(word, commit, int(when), int(tries), fault)
    except (OSError, ValueError):
        return None
    return said if word in WORDS and COMMIT.fullmatch(commit) else None


def lay(path: str, line: str) -> None:
    """On the disk itself once this returns: the power may go in the next moment."""
    new = at(f"{path}.new")
    new.write_text(f"{line}\n")
    new.chmod(0o644)
    flush(new)
    new.replace(at(path))
    flush(new.parent)


def tell(word: str, commit: str, tries: int = 0, fault: str = NO_FAULT) -> None:
    lay(SAID, f"{word} {commit} {int(time.time())} {tries} {fault}")
    log(f"{word}: {commit}")


def clear() -> None:
    lay(CLEAR, str(int(time.time())))


def flush(path: Path) -> None:
    """`fsync` alone leaves it in the drive's own memory."""
    file = os.open(path, os.O_RDONLY)
    try:
        fcntl.fcntl(file, fcntl.F_FULLFSYNC)
    finally:
        os.close(file)


def log(text: object) -> None:
    print(time.strftime("%Y-%m-%d %H:%M:%S"), text, flush=True)


def shorten() -> None:
    """Leaves the last part of a long log. launchd holds this very file open, and adds to its end."""
    if not at(LOG).exists() or at(LOG).stat().st_size <= LOG_ROOM:
        return
    with at(LOG).open("r+b") as file:
        file.seek(-LOG_KEPT, os.SEEK_END)
        kept = file.read().split(b"\n", 1)[-1]
        file.seek(0)
        file.write(kept)
        file.truncate()


class Try(NamedTuple):
    live: str
    failed: int  # How often before, and by what fault.
    fault: str


def failures(before: Said | None, live: str) -> Try:
    """How often this release has failed. One that brings this machine the same is the same."""
    never = Try(live, 0, NO_FAULT)
    if not before or not before.tries:
        return never
    try:
        same = packed(before.commit) == packed(live)
    except Later:  # That commit is gone.
        return never
    return Try(live, before.tries, before.fault) if same else never


def wanted() -> Try | None:
    """The release to install now."""
    before = said_before()
    with repository():
        try:
            live = judge()
        except NotOurs as commit:
            if not before or before[:2] != (FOREIGN, str(commit)):
                tell(FOREIGN, str(commit), fault=FOREIGN)
            return None
        if not live:
            if before and before.fault != NO_FAULT:
                at(SAID).unlink()
            clear()
            return None
        found = failures(before, live)
    if found.failed >= TRIES:
        return None
    # A time that lies ahead is of a clock that went wrong.
    if before and before.word != FOREIGN and 0 <= time.time() - before.when < BETWEEN:
        return None
    return found


def stopped() -> bool:
    """Whether somebody here has stopped all work. What cannot be read stops it too."""
    try:
        word = os.open(at(STOP), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    with os.fdopen(word, "rb") as file:
        if not stat.S_ISREG(os.fstat(word).st_mode):
            return True
        return file.read(100).strip() not in (b"games", b"all")


def under_way() -> bool:
    """Whether a film is read or taught. No answer counts as yes."""
    words = ["/bin/sh", str(at(SETUP)), "idle"]
    try:
        done = subprocess.run(
            words, env=clean(), stdin=subprocess.DEVNULL, timeout=MINUTE, check=False
        )
    except subprocess.TimeoutExpired:
        return True
    return done.returncode != 0


def rests(mark: BinaryIO) -> bool:
    """Waits until nothing is read. While the mark is locked the courier takes nothing new."""
    until = time.monotonic() + PATIENCE
    held = False
    while not stopped():
        if not held:
            try:
                fcntl.flock(mark, fcntl.LOCK_EX | fcntl.LOCK_NB)
                held = True
            except BlockingIOError:
                pass
        if (held and not under_way()) or time.monotonic() >= until:
            return True
        time.sleep(MINUTE)
    return False


def end(running: subprocess.Popen[bytes]) -> None:
    """Breaks an update off. It puts the old code back by itself; if it cannot, the next start does."""
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    os.killpg(running.pid, signal.SIGTERM)
    try:
        running.wait(BACK_LIMIT)
    except subprocess.TimeoutExpired:
        os.killpg(running.pid, signal.SIGKILL)


def update(release: Try) -> int:
    """The release's own set-up, out of the checked code, puts it in place. Too long is its fault."""
    with repository():
        status, program = git("show", f"{release.live}:video/places/own/setup.sh")
    if status:
        raise Later("git show failed")
    at(NEXT).write_bytes(program)
    words = ["/bin/sh", str(at(NEXT)), "update", release.live, "followed"]
    tell(BEGUN, *release)
    until = time.monotonic() + UPDATE_LIMIT
    late = False
    with subprocess.Popen(
        words, env=clean(), stdin=subprocess.DEVNULL, start_new_session=True
    ) as running:
        try:
            while running.poll() is None and not late and not stopped():
                time.sleep(1)
                late = time.monotonic() >= until
        finally:
            if running.poll() is None:
                end(running)
    return FAILED if late else running.returncode


def close(release: Try, status: int) -> None:
    """Writes down how a try ended."""
    live, failed, fault = release
    try:
        done = installed() == live
    except Later:
        done = False
    if done:
        clear()
        tell("updated", live)
    elif status in FAULTS:
        word = FAULTS[status]
        # A safety check that failed once stays said, whatever fails after it.
        tell(word, live, failed + 1, WALLS if fault == WALLS else word)
    else:
        tell("waits", live, failed, fault)


def follow() -> None:
    before = said_before()
    if before and before.word == BEGUN:
        close(Try(before.commit, before.tries, before.fault), FAILED)
    if not wanted():
        return
    with at(UPDATING).open("ab") as mark:
        if not rests(mark):
            return
        room(BUILD_ROOM)
        found = wanted()  # The newest one: hours may have passed.
        if not found:
            return
        close(found, update(found))


def main(words: list[str]) -> int:
    os.umask(0o022)
    try:
        match words:
            case []:
                signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
                shorten()
                follow()
            case ["holds"]:
                with repository():
                    holds(f"{SIGNERS}.new")
            case ["try"]:
                with repository():
                    print(tried(followed=False))
            case ["try", "followed"]:
                with repository():
                    print(tried(followed=True))
            case _:
                return 64
    except Rubbish as why:
        log(why)
        return 1
    except Later as why:
        log(why)
        return LATER
    except NotOurs as commit:
        log(f"not ours: {commit}")
        return NOT_OURS
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
