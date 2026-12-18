#!/usr/bin/env bash
# cf build writes Docker tags into its output. The images live in the
# runner's Docker daemon and cf's dry run doesn't check that they exist.
set -euo pipefail
case "${1:-}" in
  save|restore|verify) ;;
  *) echo "Expected save, restore or verify." >&2; exit 1 ;;
esac

output=.cloudflare/output
archive="$output/images.tar.zst"
shopt -s nullglob
configs=("$output"/v1/containers/*/container.config.json)
(( ${#configs[@]} )) || exit 0
# A container may use one image or a map of images. Registry references
# and rollbacks to commits without local builds need no transfer.
refs=$(jq -rs '[.[] | (.image, .images[]?) | .localReference? // empty] | unique[]' "${configs[@]}")
[[ -n "$refs" ]] || exit 0
images=()
while IFS= read -r tag; do images+=("$tag"); done <<<"$refs"

if [[ "$1" = restore ]]; then
  docker image load --input "$archive"
fi
docker image inspect --format '{{.Id}}' -- "${images[@]}"
if [[ "$1" = save ]]; then
  docker image save -- "${images[@]}" | zstd -q -T2 -2 > "$archive"
fi
