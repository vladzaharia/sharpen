#!/bin/sh
# boxed.sh <folder> <command...>: the command with no key, token or network, writing in
# <folder> only (convert.sb). Its own output goes where the caller sent it.
set -eu
folder=$(cd "$1" && pwd -P)
shift
exec env -i PATH=/usr/bin:/bin HOME="$folder" TMPDIR="$folder" PYTHONDONTWRITEBYTECODE=1 \
  ${DEVELOPER_DIR:+"DEVELOPER_DIR=$DEVELOPER_DIR"} \
  /usr/bin/sandbox-exec -D FOLDER="$folder" -f "$(dirname "$0")/convert.sb" "$@"
