"""The open set as one plain tar, the same bytes every time: what the app's container counts a
number reader on.

    python3 open_set.py <folder with the arrays> <the tar to write>

Prints what `video/open-set.json` says of the file.
"""
import hashlib, json, os, sys, tarfile
from pathlib import Path

import numpy as np

ARRAYS = ('exam.npy', 'exam-at.npy', 'exam-y.npy')  # In this order.


def make(folder, to):
    half = to.with_name(to.name + '.tmp')
    with tarfile.open(half, 'w', format=tarfile.USTAR_FORMAT) as tar:
        for name in ARRAYS:
            # A TarInfo of its own: no time, owner or mode of this machine.
            member = tarfile.TarInfo(name); member.size = (folder / name).stat().st_size
            with (folder / name).open('rb') as f: tar.addfile(member, f)
    os.replace(half, to)
    with to.open('rb') as f: sha = hashlib.file_digest(f, 'sha256').hexdigest()
    return {'sha256': sha, 'bytes': to.stat().st_size, 'cuts': len(np.load(folder / 'exam-y.npy', allow_pickle=False))}


if __name__ == '__main__': print(json.dumps(make(Path(sys.argv[1]), Path(sys.argv[2]))))
