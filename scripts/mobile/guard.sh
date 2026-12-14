#!/usr/bin/env bash
# A dispatch may publish only the reviewed, deployed revision of protected main.
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == vladzaharia/sharpen && "$GITHUB_EVENT_NAME" == workflow_dispatch &&
   "$GITHUB_REF" == refs/heads/main && "$GITHUB_REF_PROTECTED" == true ]] || exit 1
test "$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)" = "$GITHUB_SHA"
verdict="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/deploy.yml/runs?branch=main&event=push&head_sha=$GITHUB_SHA" \
  --jq '[.workflow_runs[] | select(.head_sha == env.GITHUB_SHA and .conclusion == "success")] | length')"
if [[ "$verdict" -lt 1 ]]; then
  echo "::error::Deploy has not passed on the selected revision."
  exit 1
fi
if [[ ${1:-} == --deployed-only ]]; then exit 0; fi
[[ "$VERSION" =~ ^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}$ && ${#VERSION} -le 32 ]] || exit 1
[[ "$GITHUB_RUN_NUMBER" =~ ^[1-9][0-9]{0,7}$ && "$GITHUB_RUN_ATTEMPT" =~ ^[1-9][0-9]?$ ]] || exit 1
# Keep a release number on retries. Signing is deterministic in intent and an
# existing release or TestFlight build must never be overwritten.
echo "code=$((1000 + GITHUB_RUN_NUMBER))" >> "$GITHUB_OUTPUT"
