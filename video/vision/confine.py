"""Run one media tool with no sockets, no child processes and fixed resource ceilings."""

from __future__ import annotations

import ctypes
import os
import resource
import shutil
import struct
import sys

# Virtual memory for one tool: room for a 4K transcode, a third of the instance.
MAX_ADDRESS = 4 * 1024**3
# No tool writes a file larger than the largest film a job accepts.
MAX_WRITE = 8 * 1024**3
# Containers and the codecs cameras record in. Nothing else is opened or decoded.
CODECS = (
    "h264,hevc,mpeg4,mpeg2video,mjpeg,vp8,vp9,av1,libdav1d,prores,"
    "aac,mp3,mp3float,opus,vorbis,pcm_s16le,pcm_s16be,pcm_mulaw,pcm_alaw,"
    # The other tracks a camera or editor leaves in a film: ffprobe opens every one.
    "ac3,eac3,mp2,mp2float,pcm_u8,pcm_s24le,pcm_s24be,pcm_s32le,pcm_f32le,alac,flac,"
    "adpcm_ima_wav,adpcm_ms,amrnb,pgssub,mov_text,png"
)

# audit architecture, clone, then socket, ptrace, process_vm_readv/writev, io_uring_setup
# and, where the architecture has them, fork and vfork.
_MACHINES = {
    "x86_64": (0xC000003E, 56, (41, 101, 310, 311, 425, 57, 58)),
    "aarch64": (0xC00000B7, 220, (198, 117, 270, 271, 425)),
}
_CLONE3 = 435
_CLONE_THREAD = 0x10000
_LOAD, _EQUAL, _AT_LEAST, _ANY_BIT, _RETURN = 0x20, 0x15, 0x35, 0x45, 0x06
_ALLOW, _KILL, _ERRNO = 0x7FFF0000, 0x80000000, 0x00050000
_EPERM, _ENOSYS = 1, 38


def confined(command: list[str], path: str | None = None) -> list[str]:
    """The same command behind the limits above. Linux only; a missing tool stays missing."""
    if sys.platform != "linux" or not shutil.which(command[0], path=path):
        return command
    return [sys.executable, "-I", "-S", __file__, *command]


def _filter() -> bytes:
    arch, clone, denied = _MACHINES[os.uname().machine]
    program = [
        (_LOAD, 0, 0, 4),
        (_EQUAL, 1, 0, arch),
        (_RETURN, 0, 0, _KILL),
        (_LOAD, 0, 0, 0),
        # The x32 numbers would pass the comparisons below.
        (_AT_LEAST, 0, 1, 0x40000000),
        (_RETURN, 0, 0, _KILL),
    ]
    for number in denied:
        program += [(_EQUAL, 0, 1, number), (_RETURN, 0, 0, _ERRNO | _EPERM)]
    program += [
        # clone3 hides its flags in memory; libc falls back to clone, which is checked.
        (_EQUAL, 0, 1, _CLONE3),
        (_RETURN, 0, 0, _ERRNO | _ENOSYS),
        # Threads are allowed, new processes are not.
        (_EQUAL, 0, 3, clone),
        (_LOAD, 0, 0, 16),
        (_ANY_BIT, 1, 0, _CLONE_THREAD),
        (_RETURN, 0, 0, _ERRNO | _EPERM),
        (_RETURN, 0, 0, _ALLOW),
    ]
    return b"".join(struct.pack("HBBI", *line) for line in program)


class _Program(ctypes.Structure):
    _fields_ = (("length", ctypes.c_ushort), ("filter", ctypes.c_void_p))


def _prctl(option: int, *args: object) -> None:
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(option, *args, *[0] * (4 - len(args))):
        raise OSError(ctypes.get_errno(), "prctl")


def private() -> None:
    """Keep this process's memory and environment closed to others of the same user."""
    if sys.platform == "linux":
        _prctl(4, 0)  # PR_SET_DUMPABLE


def main(command: list[str]) -> None:
    for kind, value in (
        (resource.RLIMIT_AS, MAX_ADDRESS),
        (resource.RLIMIT_FSIZE, MAX_WRITE),
        (resource.RLIMIT_CORE, 0),
    ):
        hard = resource.getrlimit(kind)[1]
        limit = value if hard == resource.RLIM_INFINITY else min(value, hard)
        resource.setrlimit(kind, (limit, limit))
    code = _filter()
    buffer = ctypes.create_string_buffer(code, len(code))
    program = _Program(len(code) // 8, ctypes.cast(buffer, ctypes.c_void_p))
    _prctl(38, 1)  # PR_SET_NO_NEW_PRIVS, required before an unprivileged filter
    _prctl(22, 2, ctypes.byref(program))  # PR_SET_SECCOMP, filter mode
    os.execvp(command[0], command)


if __name__ == "__main__":
    main(sys.argv[1:])
