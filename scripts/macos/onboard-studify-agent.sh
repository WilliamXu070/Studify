#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

EXPECTED_BRANCH="codex/macos-spotx-bash-testing"
PROFILE="default"
MEDIA_ROOT="${HOME}/Desktop/Spotify"
REMOTE_DEBUG_PORT="9223"
FULL="false"
LAUNCH="false"
LIVE="false"

usage() {
  cat <<'EOF'
Usage:
  bash ./scripts/macos/onboard-studify-agent.sh [options]

Options:
  --full                       Run the complete portable JavaScript suite
  --launch                     Build/apply Studify, launch Spotify, and run the live probe
  --live                       Inspect an already-running Spotify CDP session
  --profile <name>             Studify profile (default: default)
  --media-root <path>          Real audio root (default: ~/Desktop/Spotify)
  --remote-debug-port <port>   Spotify CDP port (default: 9223)
  -h, --help                   Show this help
EOF
}

expand_home() {
  case "$1" in
    "~") printf '%s\n' "${HOME}" ;;
    "~/"*) printf '%s/%s\n' "${HOME}" "${1#~/}" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

fail() {
  echo "[Studify macOS onboarding] $*" >&2
  exit 1
}

warn() {
  echo "[Studify macOS onboarding] Warning: $*" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --full) FULL="true"; shift ;;
    --launch) LAUNCH="true"; LIVE="true"; shift ;;
    --live) LIVE="true"; shift ;;
    --profile) PROFILE="${2:?--profile requires a value}"; shift 2 ;;
    --media-root) MEDIA_ROOT="$(expand_home "${2:?--media-root requires a value}")"; shift 2 ;;
    --remote-debug-port) REMOTE_DEBUG_PORT="${2:?--remote-debug-port requires a value}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unsupported argument: $1" ;;
  esac
done

[[ "$(uname -s)" == "Darwin" ]] || fail "This onboarding command must run on the MacBook."
[[ "${PROFILE}" =~ ^[A-Za-z0-9_.-]+$ ]] || fail "Invalid profile: ${PROFILE}"
if [[ ! "${REMOTE_DEBUG_PORT}" =~ ^[0-9]+$ ]] ||
  (( REMOTE_DEBUG_PORT < 1 || REMOTE_DEBUG_PORT > 65535 )); then
  fail "Invalid remote debug port: ${REMOTE_DEBUG_PORT}"
fi

cd "${REPO_ROOT}"

for command_name in bash git node; do
  command -v "${command_name}" >/dev/null 2>&1 ||
    fail "Required command is missing: ${command_name}"
done

ACTUAL_BRANCH="$(git branch --show-current)"
[[ "${ACTUAL_BRANCH}" == "${EXPECTED_BRANCH}" ]] ||
  fail "Expected branch ${EXPECTED_BRANCH}, found ${ACTUAL_BRANCH:-detached HEAD}."

REQUIRED_PATHS=(
  "scripts/Start-SpotXLab-Mac.sh"
  "scripts/Start-SpotXLab-Mac.md"
  "scripts/macos/build-studify-runtime.mjs"
  "scripts/macos/verify-studify-runtime.mjs"
  "scripts/macos/probe-studify-toggle.mjs"
  "scripts/macos/spotx-bash.lock.json"
  "labs/spotx-lab/helpers/js-helper/studify/helper-manifest.json"
  "tests/platform/macos/AGENT-ONBOARDING.md"
  "tests/platform/macos/TEST-PLAN.md"
  "tests/platform/macos/EVIDENCE-TEMPLATE.md"
)
for required_path in "${REQUIRED_PATHS[@]}"; do
  [[ -f "${required_path}" ]] || fail "Required onboarding file is missing: ${required_path}"
done

echo "[Studify macOS onboarding] Branch and source layout are correct."
git status --short
git diff --check

bash -n scripts/Start-SpotXLab-Mac.sh
bash -n scripts/macos/onboard-studify-agent.sh
node --check scripts/macos/build-studify-runtime.mjs
node --check scripts/macos/verify-studify-runtime.mjs
node --check scripts/macos/probe-studify-toggle.mjs

FOCUSED_TESTS=(
  "tests/unit/js/studify-macos-onboarding-contract.test.js"
  "tests/unit/js/studify-macos-launcher-contract.test.js"
  "tests/unit/js/studify-macos-runner-contract.test.js"
  "tests/unit/js/studify-macos-runtime-builder.test.js"
  "tests/unit/js/studify-mode-bridge.test.js"
)
node --test "${FOCUSED_TESTS[@]}"

if [[ "${FULL}" == "true" ]]; then
  node --test tests/unit/js/*.test.js
fi

PROFILE_STATE="${REPO_ROOT}/labs/spotx-lab/state/${PROFILE}/studify-download-cache"
RUNTIME_DATA_READY="true"
if [[ ! -d "/Applications/Spotify.app" ]]; then
  warn "Spotify.app is missing from /Applications."
  RUNTIME_DATA_READY="false"
fi
if [[ ! -f "${HOME}/Library/Application Support/Spotify/prefs" ]]; then
  warn "Spotify prefs are missing; open Spotify, sign in, and quit once."
  RUNTIME_DATA_READY="false"
fi
if [[ ! -d "${PROFILE_STATE}" ]] ||
  [[ -z "$(find "${PROFILE_STATE}" -type f -print -quit 2>/dev/null)" ]]; then
  warn "Canonical schema-v3 profile state is missing or empty: ${PROFILE_STATE}"
  RUNTIME_DATA_READY="false"
fi
if [[ ! -d "${MEDIA_ROOT}" ]] ||
  [[ -z "$(find "${MEDIA_ROOT}" -type f -print -quit 2>/dev/null)" ]]; then
  warn "Real Mac-local audio root is missing or empty: ${MEDIA_ROOT}"
  RUNTIME_DATA_READY="false"
fi

if [[ "${LAUNCH}" == "true" ]]; then
  [[ "${RUNTIME_DATA_READY}" == "true" ]] ||
    fail "Live launch requires Spotify, prefs, schema-v3 state, and real Mac-local media."
  bash ./scripts/Start-SpotXLab-Mac.sh \
    --profile "${PROFILE}" \
    --media-root "${MEDIA_ROOT}" \
    --remote-debug-port "${REMOTE_DEBUG_PORT}" \
    --background-launch
fi

if [[ "${LIVE}" == "true" ]]; then
  node ./scripts/macos/probe-studify-toggle.mjs \
    --port "${REMOTE_DEBUG_PORT}" \
    --action inspect
fi

echo
echo "[Studify macOS onboarding] ONBOARDING_READY"
echo "Read next: tests/platform/macos/AGENT-ONBOARDING.md"
echo "Execution plan: tests/platform/macos/TEST-PLAN.md"
echo "Run evidence: tests/platform/macos/EVIDENCE-TEMPLATE.md"
if [[ "${RUNTIME_DATA_READY}" != "true" ]]; then
  echo "Runtime data is incomplete; portable flow development is ready, live playback acceptance is not."
fi
