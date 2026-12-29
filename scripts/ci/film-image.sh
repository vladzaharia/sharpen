#!/usr/bin/env bash
# cf build writes a local Docker tag into the Worker output. Every Actions
# runner has its own Docker daemon, so keep that image alongside the Worker.
set -euo pipefail

bundle="${RUNNER_TEMP:?}/sharpen-film"
config=.cloudflare/output/v1/containers/sharpen-hone-video/container.config.json

case "${1:-}" in
  save)
    mkdir -m 700 "$bundle"
    cp "$config" "$bundle/container.config.json"
    ;;
  test) ;;
  restore)
    # A tag from a different build must never be loaded for this Worker.
    cmp "$config" "$bundle/container.config.json"
    ;;
  *) echo "Expected save, test or restore" >&2; exit 1 ;;
esac

image=$(jq -er 'select(.name == "sharpen-hone-video") | .image.localReference | strings' "$bundle/container.config.json")
if ! [[ "$image" =~ ^cloudflare-build/[a-z0-9]+/sharpen-hone-video:[a-z0-9]+$ ]]; then
  echo "Missing or unexpected film image reference" >&2
  exit 1
fi

image_id() {
  docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$image"
}

if [ "$1" = save ]; then
  image_id > "$bundle/identity"
  grep -Eq '^sha256:[0-9a-f]{64} linux/amd64$' "$bundle/identity"
  docker image save "$image" | zstd -q -T2 -o "$bundle/film.tar.zst"
else
  zstd -qdc "$bundle/film.tar.zst" | docker image load --quiet
  image_id | cmp - "$bundle/identity"
  if [ "$1" = test ]; then
    offline=(--rm --network none)
    # The tests, and the repository files they read that the image does not hold.
    for path in video/tests video/places video/teach video/lab/weights/upload.py video/weights.json \
      test/fixtures/record test/fixtures/asks test/fixtures/bodies test/fixtures/places \
      test/fixtures/save test/fixtures/sheets test/fixtures/places-report.json src/team/coaching/record/form.ts; do
      offline+=(-v "$PWD/$path:/app/$path:ro")
    done
    # Each runner of the matrix takes its share of the files; by hand, one takes them all.
    shard=${SHARD:-1/1}
    files=$(node scripts/ci/film-files.mjs --shard="$shard")
    [ -n "$files" ]
    # Require the image's own detector before exercising the no-model fallback, on one runner.
    if [[ "$shard" == 1/* ]]; then
      docker run "${offline[@]}" "$image" sh -ec '
        : "${HONE_YOLOX_PATH:?Missing bundled detector setting}"
        exec python3 -B -m unittest tests/test_image_detector.py
      '
    fi
    # shellcheck disable=SC2086 # One argument a file.
    docker run "${offline[@]}" -e HONE_YOLOX_PATH= "$image" python3 -B tests/run_files.py $files
  fi
fi
