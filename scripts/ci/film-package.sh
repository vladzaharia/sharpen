#!/usr/bin/env bash
# The film program as one archive for a place of our own: the files the container's
# image takes from this repository, and needs.txt, all as the commit holds them. The same
# commit gives the same bytes on one machine; another zlib may pack them otherwise, so
# the package that counts is the one CI builds beside its release.
# Writes FOLDER/<sha256>.tar.gz, removes any other package there, prints the hash.
set -euo pipefail

folder=${1:?Name the folder for the package}
mkdir -p "$folder"
folder=$(cd "$folder" && pwd)
cd "$(dirname "$0")/../.."

python3 -I -B - "$folder" <<'PY'
import gzip, hashlib, io, re, subprocess, sys, tarfile
from pathlib import Path

folder = Path(sys.argv[1])
def git(*words):
    return subprocess.run(["git", *words], check=True, capture_output=True).stdout

# What the image copies from the repository, so that the two cannot differ.
sources = [
    source
    for line in git("show", "HEAD:video/Dockerfile").decode().splitlines()
    if line.startswith("COPY ") and not line.startswith("COPY --")
    for source in line.split()[1:-1]
    if not source.startswith("video/browser/")
]
# The teaching program, which no image of ours runs: only a machine of our own.
sources.append("video/teach")
# Its walls, so that they can be tried from the package alone (video/teach/walls_trial.py).
sources += [f"video/places/{name}" for name in ("__init__.py", "film.py", "teach.sb")]
needs = "video/places/own/requirements.txt"
files = {}
with tarfile.open(fileobj=io.BytesIO(git("archive", "HEAD", "--", *sources, needs))) as tar:
    for member in tar:
        if member.issym() or member.islnk():
            sys.exit(f"A link in the film program: {member.name}")
        if member.isfile():
            files[member.name] = tar.extractfile(member).read()
files["needs.txt"] = files.pop(needs)

packed = io.BytesIO()
with gzip.GzipFile(
    filename="", mode="wb", compresslevel=9, fileobj=packed, mtime=0
) as zipped:
    with tarfile.open(fileobj=zipped, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for name in sorted(files):
            member = tarfile.TarInfo(name)  # Owner 0 and time 0.
            member.size, member.mode = len(files[name]), 0o644
            tar.addfile(member, io.BytesIO(files[name]))
data = packed.getvalue()
# The most one static file of a release may be.
if len(data) > 25 * 1024**2:
    sys.exit("The film package is too large to be a file of the release")
name = hashlib.sha256(data).hexdigest()
for old in folder.glob("*.tar.gz"):
    if re.fullmatch(r"[0-9a-f]{64}\.tar\.gz", old.name):
        old.unlink()
(folder / f"{name}.tar.gz").write_bytes(data)
print(name)
PY
