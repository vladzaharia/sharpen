"""Takes flags, access lists and closed modes off what the film's user left in a job folder.

`walls.sweep` starts it on macOS as that user, after everything else of that user has ended, so
that the courier can delete the folder. Nothing outside belongs to that user, and no link is
followed. It walks by changing folder: a path may be longer than the system takes.
"""

from __future__ import annotations

import ctypes
import os
import stat
import sys
from contextlib import suppress


def loosen(folder: str) -> None:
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


if __name__ == "__main__":
    for job in sys.argv[1:]:
        with suppress(OSError):
            loosen(job)
