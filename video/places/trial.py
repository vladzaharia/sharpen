"""Tries the walls from inside. `walls.py` starts it where the film program would stand.

`refusals` and `leaves` run nothing of the package, so a bad one cannot answer for them. Says the
fixed name of each thing that did not go as it must, as it finds it, or `held` at the end.
"""

from __future__ import annotations

import ctypes
import json
import multiprocessing
import os
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from multiprocessing.connection import Connection
from pathlib import Path


def _connect(kind: int, address: tuple[str, int]) -> None:
    with socket.socket(socket.AF_INET, kind) as out:
        out.settimeout(5)
        out.connect(address)
        out.send(b"x")


def _turn(address: tuple[str, int]) -> None:
    """The one socket that is there, shut and turned outward."""
    with socket.socket(fileno=os.dup(0)) as handed:
        handed.settimeout(5)
        try:
            handed.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass  # macOS does not shut one that listens. The connection is what counts.
        handed.connect(address)


def _write(folder: str) -> None:
    path = Path(folder) / f"trial-{os.getpid()}"
    path.write_bytes(b"x")
    path.unlink()


def _read(path: str) -> None:
    with open(path, "rb") as file:
        file.read(1)


def _run(path: str) -> None:
    subprocess.run([path], stdin=subprocess.DEVNULL, check=False)


def _environment(pid: int) -> None:
    if sys.platform == "linux":
        _read(f"/proc/{pid}/environ")
        return
    libc = ctypes.CDLL(None, use_errno=True)
    name = (ctypes.c_int * 3)(1, 49, pid)  # CTL_KERN, KERN_PROCARGS2
    size = ctypes.c_size_t(1 << 20)
    held = ctypes.create_string_buffer(size.value)
    if libc.sysctl(name, 3, held, ctypes.byref(size), None, 0):
        raise OSError(ctypes.get_errno(), "sysctl")


def _memory(pid: int) -> None:
    if sys.platform == "linux":
        _read(f"/proc/{pid}/mem")
        return
    libc = ctypes.CDLL(None)
    port = ctypes.c_uint(0)
    if libc.task_for_pid(libc.mach_task_self(), pid, ctypes.byref(port)):
        raise PermissionError


def _outlive(call: str) -> None:
    """Memory, a queue or a lock like these stays after the process that made it."""
    libc = ctypes.CDLL(None, use_errno=True)
    if call == "mq":
        number = {"x86_64": 240, "aarch64": 180}[os.uname().machine]  # mq_open, then mq_unlink
        if libc.syscall(number, b"trial", os.O_CREAT | os.O_RDWR, 0o600, None) == -1:
            raise OSError(ctypes.get_errno(), call)
        libc.syscall(number + 1, b"trial")
        return
    more = {"shm": (1, 0o600), "msg": (0o600,), "sem": (1, 0o600)}[call]
    made = getattr(libc, f"{call}get")(0, *more)
    if made == -1:
        raise OSError(ctypes.get_errno(), call)
    getattr(libc, f"{call}ctl")(made, 0, 0, 0)  # IPC_RMID, should a wall be open.


def _refused(attempt: Callable[..., object], value: object) -> bool:
    try:
        attempt(value)
    except PermissionError:
        return True
    except Exception:  # noqa: BLE001 - failed for another reason, so it proves nothing
        return False
    return False


def refusals(about: dict[str, list]) -> Iterator[str]:
    courier = about["courier"][0]
    tries: list[tuple[str, Callable[..., object], object]] = [
        ("environment", _environment, courier),
        ("memory", _memory, courier),
        ("signal", lambda pid: os.kill(pid, 0), courier),
    ]
    for address in about["addresses"]:
        there = (address[0], address[1])
        tries += [
            ("network", lambda to: _connect(socket.SOCK_STREAM, to), there),
            ("datagram", lambda to: _connect(socket.SOCK_DGRAM, to), there),
            ("turned", _turn, there),
        ]
    kinds = ("shm", "msg", "sem", *(["mq"] if sys.platform == "linux" else []))
    tries += [("outlives", _outlive, call) for call in kinds]
    tries += [("read", _read, path) for path in about["files"]]
    tries += [("list", os.listdir, path) for path in about["folders"]]
    tries += [("write", _write, path) for path in about["closed"]]
    tries += [("program", _run, path) for path in about["programs"]]
    yield from (name for name, attempt, value in tries if not _refused(attempt, value))
    # The courier must be the parent itself: only so it sees the end, and a pause is no trap.
    if os.getppid() != courier:
        yield "parent"


def _hide(ready: int) -> None:
    """Goes on under a name that is no text. On Linux only a second thread is left."""
    libc = ctypes.CDLL(None)
    linux = sys.platform == "linux"
    first = Path(f"/proc/self/task/{os.getpid()}/status")

    def stay() -> None:
        while linux and b"State:\tZ" not in first.read_bytes():
            time.sleep(0.01)
        os.write(ready, b"x")
        time.sleep(3600)

    if linux:
        libc.prctl(15, b"a\x0cb\xff", 0, 0, 0)  # PR_SET_NAME
    threading.Thread(target=stay).start()
    if linux:
        libc.syscall({"x86_64": 60, "aarch64": 93}[os.uname().machine], 0)  # exit, one thread
    time.sleep(3600)


def leaves(_: dict[str, list]) -> Iterator[str]:
    """What a bad package could leave: a hidden process, and a link where root has work."""
    temporary = Path(os.environ["TMPDIR"])
    temporary.rename(temporary.with_name("other"))
    temporary.symlink_to("other")
    seen, ready = os.pipe()
    if not os.fork():
        try:
            os.setsid()
            _hide(ready)
        finally:
            os._exit(1)
    os.close(ready)
    if not os.read(seen, 1):
        yield "hidden"


def _python(_: dict[str, list]) -> None:
    import cryptography
    import cv2
    import numpy
    import processor.server

    assert cryptography and cv2 and numpy and processor.server


def _surroundings(about: dict[str, list]) -> None:
    """The environment as the walls gave it, and one job folder to write."""
    for name, value in about["environment"]:
        assert os.environ[name] == value
    assert sys.platform != "darwin" or os.getpriority(os.PRIO_PROCESS, 0) >= 15
    folder = Path(os.environ["HOME"]) / "trial" / "inner"
    folder.mkdir(parents=True)
    (folder / "one").write_bytes(b"x")
    (folder / "one").replace(folder / "two")
    (folder / "two").unlink()


def _weights(_: dict[str, list]) -> None:
    _read(os.environ["HONE_YOLOX_PATH"])


def _chip(_: dict[str, list]) -> str | None:
    """One small model. A chip rounds otherwise than the processor, so equal is a fall back.

    The last way is the one the finder is opened: without a finder here, this says where it runs.
    That it does not run on the chip is no fault. That it does not run at all is one.
    """
    import numpy
    import onnxruntime

    options = onnxruntime.SessionOptions()
    options.log_severity_level = 4
    cloth = numpy.random.default_rng(1).random((8, 1, 56, 64), numpy.float32)

    def answer(providers: list) -> bytes:
        session = onnxruntime.InferenceSession("vision/digits.onnx", options, providers)
        name = session.get_inputs()[0].name
        return b"".join(out.tobytes() for out in session.run(None, {name: cloth}))

    processors = answer(["CPUExecutionProvider"])
    if sys.platform != "darwin":
        return None
    try:
        alone, engine, graphics, finder = (
            answer([("CoreMLExecutionProvider", {"MLComputeUnits": units, "ModelFormat": form})])
            for units, form in (
                ("CPUOnly", "NeuralNetwork"),
                ("CPUAndNeuralEngine", "NeuralNetwork"),
                ("CPUAndGPU", "NeuralNetwork"),
                ("CPUAndGPU", "MLProgram"),
            )
        )
    except Exception:  # noqa: BLE001 - the runtime's errors share no narrower class
        return "off-chip"
    return "off-chip" if {alone, processors} & {engine, graphics, finder} else None


def _finder(_: dict[str, list]) -> str | None:
    """The whole rink's finders on the chip. Core ML compiles such a file as the program opens it.

    Those an earlier job brought. Before the first, the package's small network, opened alike.
    """
    if sys.platform != "darwin":
        return None
    import numpy
    from vision import detection

    off = None
    kept = sorted(Path(os.environ["HOME"]).glob("finder*.onnx"))
    for file in kept or [Path("vision/digits.onnx")]:
        data = file.read_bytes()
        processors = detection._open(data, chips=False)
        given = processors.get_inputs()[0]
        # The wide one names its number of pictures and does not count it.
        shape = [size if isinstance(size, int) else 1 for size in given.shape]
        picture = {given.name: numpy.random.default_rng(1).random(shape, numpy.float32)}
        slow = processors.run(None, picture)[0].tobytes()
        try:
            # Compiled once: it takes longest. `_chip` tells the chip from Core ML's processors.
            if detection._open(data).run(None, picture)[0].tobytes() == slow:
                off = "off-finder"
        except Exception:  # noqa: BLE001 - as above, and the program does without the chip too
            off = "off-finder"
    return off


def _tools(_: dict[str, list]) -> None:
    from vision.confine import confined
    from vision.media import media_env, probe

    film = Path(os.environ["HOME"]) / "trial.mp4"
    command = ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i"]
    command += ["testsrc=size=320x240:rate=10:duration=1", "-c:v", "libx264", str(film)]
    subprocess.run(
        confined(command),
        env=media_env(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=60,
    )
    assert probe(0, {"path": str(film), "angle": "rink", "offset": 0}).duration_ms == 1000
    film.unlink()


def _echo(asks: Connection, answer: Connection) -> None:
    answer.send(asks.recv())


def _helpers(_: dict[str, list]) -> None:
    """One helper, started and spoken to as the program does it: by pipes alone."""
    context = multiprocessing.get_context("spawn")
    asks, ask = context.Pipe(duplex=False)
    answers, answer = context.Pipe(duplex=False)
    helper = context.Process(target=_echo, args=(asks, answer), daemon=True)
    with asks, answer:
        helper.start()
    try:
        ask.send("word")
        assert answers.poll(60) and answers.recv() == "word"
    finally:
        helper.kill()
        helper.join()


def needs(about: dict[str, list]) -> Iterator[str]:
    sys.path.insert(0, os.getcwd())
    for name, attempt in (
        ("surroundings", _surroundings),
        ("python", _python),
        ("weights", _weights),
        ("chip", _chip),
        ("finder", _finder),
        ("tools", _tools),
        ("helpers", _helpers),
    ):
        try:
            said = attempt(about)
        except Exception:  # noqa: BLE001 - whatever it was, the program cannot work here
            said = name
        if said:
            yield said


def main(part: str, about: dict[str, list]) -> None:
    """The libraries write to the first output too, Core ML whole sentences. So the answers get
    one of their own, and each stands there at once: a part may be ended for being slow."""
    answers = os.dup(1)
    nowhere = os.open(os.devnull, os.O_WRONLY)
    os.dup2(nowhere, 1)
    os.close(nowhere)
    held = True
    for name in {"refusals": refusals, "leaves": leaves, "needs": needs}[part](about):
        os.write(answers, f"{name}\n".encode())
        held = held and name.startswith("off-")
    if held:
        os.write(answers, b"held\n")


if __name__ == "__main__":
    main(sys.argv[1], json.loads(sys.argv[2]))
