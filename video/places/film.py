"""All that runs as the film's user on a machine of our own, and nothing else may.

sudo lets the courier start the script `film` beside this file as that user, and no other command.
It is told a word of a short list and what lies at fixed places. It imports nothing of ours.
"""

from __future__ import annotations

import ctypes
import os
import pwd
import shutil
import signal
import stat
import sys
from contextlib import suppress
from pathlib import Path

FILM_USER = "hone-film"
SHARED = Path("/Users/Shared/hone-courier")
# Root's, not the courier's: all that one commit brought, changed only by the set-up.
LIVE = Path("/opt/hone/live")
WEIGHTS = LIVE / "weights"
# What teaching needs installed beside Python, apart from what the film program does.
TEACHING = LIVE / "teaching"
HERE = Path(__file__).resolve().parent
# On a Mac only those the set-up brought: whole programs, whose libraries are the system's.
TOOLS = "/opt/hone/live/bin" if sys.platform == "darwin" else "/usr/local/bin:/usr/bin:/bin"
SIGNALS = {"stop": signal.SIGSTOP, "go": signal.SIGCONT, "end": signal.SIGKILL}
# What may be started, each inside its walls. The word says which, never a message: a film's
# in `own.sb`, teaching's in `teach.sb`, which opens no film and starts no media tool.
STARTS = {
    "program": "own.sb",
    "refusals": "own.sb",
    "leaves": "own.sb",
    "needs": "own.sb",
    "teach": "teach.sb",
    "teach_refusals": "teach.sb",
    "teach_needs": "teach.sb",
}
# What `teach_needs` imports, a round of teaching's needs. onnx2torch is loaded as the form turn
# loads it, without torchvision, which is not installed.
TAUGHT_BY = "coremltools, cv2, numpy, onnx, onnxruntime, onnxslim, safetensors, scipy, torch"
TAUGHT = f"from teach import form; form.onnx_to_torch(); import {TAUGHT_BY}; print('held')"
LOW = 15  # What else the machine does goes first.


def tool(name: str) -> Path:
    found = shutil.which(name, path=TOOLS)
    if not found:
        raise FileNotFoundError(name)
    return Path(found).resolve(strict=True)


def weights() -> Path:
    return Path(os.environ["HONE_YOLOX_PATH"]).resolve(strict=True)


def homes() -> list[Path]:
    """The home folder of every account, this one's among them."""
    top = Path("/Users" if sys.platform == "darwin" else "/home")
    found = {Path.home(), Path(pwd.getpwuid(os.getuid()).pw_dir)}
    if top.is_dir():
        found |= {path for path in top.iterdir() if path.is_dir() and path.name != "Shared"}
    return sorted({path.resolve() for path in found if path.is_dir()})


def environment(job: Path, what: str = "program") -> dict[str, str]:
    """All that the program is told, except its token. Nothing else of the courier's."""
    if STARTS[what] == "teach.sb":
        own = {"PYTHONPATH": str(TEACHING.resolve(strict=True))}
    else:
        tools = (str(tool(n).parent) for n in ("ffmpeg", "ffprobe"))
        own = {"PATH": os.pathsep.join(dict.fromkeys(tools)), "HONE_YOLOX_PATH": str(weights())}
    return own | {
        "HOME": str(job),
        "TMPDIR": str(job / "tmp"),
        "LC_ALL": "C.UTF-8",
        "OPENCV_LOG_LEVEL": "SILENT",
        "ORT_DISABLE_TELEMETRY": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONNOUSERSITE": "1",
        "PYTHONWARNINGS": "ignore",
    }


def command(what: str, about: str) -> list[str]:
    if what == "program":
        return [sys.executable, "-m", "processor"]
    if STARTS[what] == "teach.sb":
        python = str(Path(sys.executable).resolve(strict=True))
        if what == "teach":
            return [python, "-m", "teach.server"]
        if what == "teach_needs":
            # No -P: started in the program's folder, as `teach.server` is.
            return [python, "-c", TAUGHT]
        # These walls open no file of the courier's copy, so the trial is handed over as text.
        return [python, "-I", "-S", "-c", (HERE / "trial.py").read_text(), "refusals", about]
    # Only `needs` may see the package: a bad one cannot answer for the rest.
    alone = ["-P"] if what == "needs" else ["-I", "-S"]
    return [sys.executable, *alone, str(HERE / "trial.py"), what, about]


def walled(inner: list[str], program: Path, job: Path, what: str = "program") -> list[str]:
    walls = STARTS[what]
    teaching = walls == "teach.sb"
    env = TEACHING if teaching else Path(sys.executable).parent.parent
    folders = {
        "ENV": env.resolve(strict=True),
        "PYTHON": Path(sys.base_prefix).resolve(strict=True),
        "PROGRAM": program,
        "JOB": job,
    }
    if any(home.is_relative_to(folder) for home in homes() for folder in folders.values()):
        raise ValueError("home_inside_walls")
    files = {}
    if not teaching:
        files = {
            "WEIGHTS": weights(),
            "TRIAL": HERE / "trial.py",
            "FFMPEG": tool("ffmpeg"),
            "FFPROBE": tool("ffprobe"),
        }
    named = [f"-D{name}={path}" for name, path in (folders | files).items()]
    return ["/usr/bin/sandbox-exec", "-f", str(HERE / walls), *named, *inner]


def placed(value: str, where: Path, file: bool = False) -> Path:
    """A folder or file directly in the one place for its kind, and no link to another."""
    path = Path(value)
    if path.parent != where or path.resolve(strict=True) != path:
        raise ValueError("wrong_place")
    if not (path.is_file() if file else path.is_dir()):
        raise ValueError("wrong_kind")
    return path


def listed(user: int) -> set[int]:
    """Every process of a user on macOS, in one look. One that just ended is still there."""
    libc = ctypes.CDLL(None)
    room = 4096
    while True:
        held = (ctypes.c_int * room)()
        size = libc.proc_listpids(4, user, held, ctypes.sizeof(held))  # PROC_UID_ONLY
        if size < 0:
            raise OSError("proc_listpids")
        if size < ctypes.sizeof(held):
            return set(held[: size // ctypes.sizeof(ctypes.c_int)]) - {0}
        room *= 2


def reach(number: int) -> None:
    """To every process of this user but this one. `kill` to -1 may stop itself."""
    reached = {os.getpid()}
    for _ in range(100):
        new = listed(os.getuid()) - reached
        if not new:
            return
        for pid in new:
            with suppress(ProcessLookupError, PermissionError):
                os.kill(pid, number)
        reached |= new
    raise SystemExit("more_appear")


def loosen(folder: Path) -> None:
    """Takes flags, access lists and closed modes off what was left, so it can be deleted.

    Nothing outside belongs to this user, and no link is followed. It walks by changing folder:
    a path may be longer than the system takes.
    """
    libc = ctypes.CDLL(None)
    libc.acl_init.restype = ctypes.c_void_p
    libc.acl_set_link_np.argtypes = (ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p)
    nobody = libc.acl_init(0)
    os.chdir(folder)
    levels = [os.listdir()]
    while levels:
        if not levels[-1]:
            levels.pop()
            if levels:
                os.chdir("..")
            continue
        name = levels[-1].pop()
        mode = os.lstat(name).st_mode
        # What the courier made stays as it is: that is refused, and need not change.
        with suppress(OSError):
            os.lchflags(name, 0)
        libc.acl_set_link_np(os.fsencode(name), 0x100, nobody)  # ACL_TYPE_EXTENDED
        if stat.S_ISDIR(mode):
            with suppress(OSError):
                os.chmod(name, 0o777)
            with suppress(OSError):
                held = os.listdir(name)
                os.chdir(name)
                levels.append(held)


def main(arguments: list[str]) -> None:
    what, *rest = arguments  # The courier's, so nothing is taken that is not asked for.
    if what in SIGNALS and not rest:
        if pwd.getpwuid(os.getuid()).pw_name != FILM_USER:
            raise SystemExit("not_the_film_user")
        reach(SIGNALS[what])
    elif what == "loosen":
        for job in rest:
            with suppress(OSError):
                loosen(placed(job, SHARED / "jobs"))
    elif what in STARTS and len(rest) == 3:
        program = placed(rest[0], SHARED / "packages")
        job = placed(rest[1], SHARED / "jobs")
        if STARTS[what] != "teach.sb":
            placed(os.environ["HONE_YOLOX_PATH"], WEIGHTS, file=True)
        told = environment(job, what)
        if what in ("program", "teach"):
            told |= {"HONE_RUN_TOKEN": os.environ["HONE_RUN_TOKEN"], "HONE_SOCKET": "0"}
        inner = walled(command(what, rest[2]), program, job, what)
        os.chdir(program / "video")
        os.nice(LOW)
        os.execve(inner[0], inner, told)
    else:
        raise SystemExit("unknown_word")


if __name__ == "__main__":
    main(sys.argv[1:])
