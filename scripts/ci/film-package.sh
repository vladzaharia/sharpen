#!/usr/bin/env bash
# The film program as one archive for a place of our own: the files the container's
# image takes from this repository, and needs.txt. The same code gives the same bytes.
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
# What the image copies from the repository, so that the two cannot differ.
sources = [
    source
    for line in Path("video/Dockerfile").read_text().splitlines()
    if line.startswith("COPY ") and not line.startswith("COPY --")
    for source in line.split()[1:-1]
    if not source.startswith("video/browser/")
]
listed = subprocess.run(
    ["git", "ls-files", "-z", "--", *sources], check=True, capture_output=True
).stdout.decode()
files = {name: Path(name) for name in listed.split("\0") if name}
files["needs.txt"] = Path("video/places/own/requirements.txt")

packed = io.BytesIO()
with gzip.GzipFile(filename="", mode="wb", fileobj=packed, mtime=0) as zipped:
    with tarfile.open(fileobj=zipped, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for name in sorted(files):
            if files[name].is_symlink():
                sys.exit(f"A link in the film program: {name}")
            data = files[name].read_bytes()
            member = tarfile.TarInfo(name)  # Owner 0 and time 0.
            member.size, member.mode = len(data), 0o644
            tar.addfile(member, io.BytesIO(data))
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
