"""probe.py <folder> <file outside it>...: run inside boxed.sh, it tries what the box must refuse.

A write in the folder works. A write to any other file, and a connection, are not permitted.
"""

import socket
import sys
from pathlib import Path


def refused(what: str, act) -> None:
    try:
        act()
    except PermissionError:
        return
    except OSError:
        pass
    sys.exit(f"The box let through: {what}.")


def main() -> None:
    folder, *outside = sys.argv[1:]
    Path(folder, "probe").write_text("")
    for n, path in enumerate(outside):
        refused(f"write {n}", lambda path=path: open(path, "a").close())
    # Nothing listens there: without the box the answer is "refused", which is not "not permitted".
    refused("network", lambda: socket.create_connection(("127.0.0.1", 9), 2))
    print("The box holds.")


if __name__ == "__main__":
    main()
