#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

PROFILE="default"
SPOTIFY_APP="/Applications/Spotify.app"
MEDIA_ROOT="${HOME}/Desktop/Spotify"
REMOTE_DEBUG_PORT="9223"
REPATCH="false"
FAST="false"
PREMIUM="false"
RESTORE="false"
VERIFY_ONLY="false"
BACKGROUND_LAUNCH="false"

usage() {
  cat <<'EOF'
Usage:
  bash ./scripts/Start-SpotXLab-Mac.sh [options]

Options:
  --profile <name>             Studify profile (default: default)
  --spotify-app <path>         Spotify.app path (default: /Applications/Spotify.app)
  --media-root <path>          Real audio root (default: ~/Desktop/Spotify)
  --remote-debug-port <port>   CDP port (default: 9223)
  --repatch                    Force SpotX-Bash and Spicetify to reapply
  --fast                       Require an existing base patch and update only Studify when needed
  --premium                    Use SpotX-Bash premium-tier mode
  --restore                    Restore the latest pre-Studify Spotify.app backup
  --verify-only                Check prerequisites and paths without patching or launching
  --background-launch          Launch Spotify behind the current app for automated CDP tests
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

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="${2:?--profile requires a value}"; shift 2 ;;
    --spotify-app) SPOTIFY_APP="$(expand_home "${2:?--spotify-app requires a value}")"; shift 2 ;;
    --media-root) MEDIA_ROOT="$(expand_home "${2:?--media-root requires a value}")"; shift 2 ;;
    --remote-debug-port) REMOTE_DEBUG_PORT="${2:?--remote-debug-port requires a value}"; shift 2 ;;
    --repatch) REPATCH="true"; shift ;;
    --fast) FAST="true"; shift ;;
    --premium) PREMIUM="true"; shift ;;
    --restore) RESTORE="true"; shift ;;
    --verify-only) VERIFY_ONLY="true"; shift ;;
    --background-launch) BACKGROUND_LAUNCH="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unsupported argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Start-SpotXLab-Mac.sh must run on macOS." >&2
  exit 1
fi
if [[ ! "${PROFILE}" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  echo "Invalid profile: ${PROFILE}" >&2
  exit 1
fi
if [[ ! "${REMOTE_DEBUG_PORT}" =~ ^[0-9]+$ ]] || (( REMOTE_DEBUG_PORT < 1 || REMOTE_DEBUG_PORT > 65535 )); then
  echo "Invalid remote debug port: ${REMOTE_DEBUG_PORT}" >&2
  exit 1
fi
if [[ "${SPOTIFY_APP}" != /*/Spotify.app ]] || [[ "${SPOTIFY_APP}" == "/Spotify.app" ]]; then
  echo "--spotify-app must be an absolute path ending in Spotify.app: ${SPOTIFY_APP}" >&2
  exit 1
fi

INFO_PLIST="${SPOTIFY_APP}/Contents/Info.plist"
SPOTIFY_BINARY="${SPOTIFY_APP}/Contents/MacOS/Spotify"
SPOTIFY_RESOURCES="${SPOTIFY_APP}/Contents/Resources"
XPUI_ARCHIVE="${SPOTIFY_RESOURCES}/Apps/xpui.spa"
XPUI_UNPACKED="${SPOTIFY_RESOURCES}/Apps/xpui"
SPOTIFY_PREFS="${HOME}/Library/Application Support/Spotify/prefs"
PROFILE_STATE="${REPO_ROOT}/labs/spotx-lab/state/${PROFILE}/studify-download-cache"
WORKSPACE="${REPO_ROOT}/labs/spotx-lab/workspace/${PROFILE}/macos"
SERVICE_ROOT="${HOME}/Library/Application Support/Studify/SpotXLab/${PROFILE}"
LOG_ROOT="${SERVICE_ROOT}/logs"
BACKUP_BASE="${HOME}/Library/Application Support/Studify/SpotXLab/backups"
RUNTIME_REPORT="${WORKSPACE}/runtime-build-report.json"
READINESS_REPORT="${SERVICE_ROOT}/readiness.json"
INSTALL_STAMP="${SERVICE_ROOT}/install-stamp.json"
SPICETIFY_ROOT="${SPICETIFY_CONFIG:-${HOME}/.config/spicetify}"
SPICETIFY_EXTENSION_DIR="${SPICETIFY_ROOT}/Extensions"
SPICETIFY_EXTENSION="${SPICETIFY_EXTENSION_DIR}/studify.js"
LOCK_FILE="${REPO_ROOT}/scripts/macos/spotx-bash.lock.json"
BUILDER="${REPO_ROOT}/scripts/macos/build-studify-runtime.mjs"
VERIFIER="${REPO_ROOT}/scripts/macos/verify-studify-runtime.mjs"
LOCAL_MEDIA_SERVER="${REPO_ROOT}/scripts/StudifyLocalMediaServer.py"
DOWNLOAD_SERVER="${REPO_ROOT}/download-handle/server.js"
PYTHON_REQUIREMENTS="${REPO_ROOT}/scripts/studify-exporter/requirements.txt"
PYTHON_RUNTIME_ROOT="${SERVICE_ROOT}/python-runtime"
PYTHON_RUNTIME="${PYTHON_RUNTIME_ROOT}/bin/python3"

fail() {
  echo "[Studify macOS] $*" >&2
  exit 1
}

require_file() {
  [[ -f "$1" ]] || fail "Required file not found: $1"
}

require_spotify() {
  [[ -d "${SPOTIFY_APP}" ]] || fail "Spotify.app not found: ${SPOTIFY_APP}. Install and sign in to Spotify first."
  require_file "${INFO_PLIST}"
  require_file "${SPOTIFY_BINARY}"
  if [[ ! -f "${XPUI_ARCHIVE}" && ! -d "${XPUI_UNPACKED}" ]]; then
    fail "Spotify XPUI resources are missing: expected ${XPUI_ARCHIVE} or ${XPUI_UNPACKED}"
  fi
  [[ -f "${SPOTIFY_PREFS}" ]] || fail "Spotify prefs are missing. Open Spotify, sign in, leave it running for 60 seconds, quit it, and rerun."
}

brew_install_if_missing() {
  local command_name="$1"
  local formula="$2"
  if command -v "${command_name}" >/dev/null 2>&1; then
    return
  fi
  if ! command -v brew >/dev/null 2>&1; then
    fail "'${command_name}' is missing and Homebrew is unavailable. Install Homebrew, then run: brew install ${formula}"
  fi
  echo "[Studify macOS] Installing ${formula}..."
  brew install "${formula}"
  command -v "${command_name}" >/dev/null 2>&1 || fail "${formula} installed but '${command_name}' is still unavailable."
}

ensure_python_runtime() {
  require_file "${PYTHON_REQUIREMENTS}"
  if [[ ! -x "${PYTHON_RUNTIME}" ]]; then
    echo "[Studify macOS] Creating isolated Python runtime..."
    mkdir -p "${PYTHON_RUNTIME_ROOT}"
    python3 -m venv "${PYTHON_RUNTIME_ROOT}"
  fi
  if ! "${PYTHON_RUNTIME}" -c 'import requests' >/dev/null 2>&1; then
    echo "[Studify macOS] Installing Python runtime requirements..."
    "${PYTHON_RUNTIME}" -m pip install --disable-pip-version-check -r "${PYTHON_REQUIREMENTS}"
  fi
  "${PYTHON_RUNTIME}" -c 'import requests' >/dev/null 2>&1 ||
    fail "Python runtime requirements are unavailable: ${PYTHON_RUNTIME}"
}

check_prerequisites() {
  command -v curl >/dev/null 2>&1 || fail "curl is required."
  command -v codesign >/dev/null 2>&1 || fail "codesign is required. Run: xcode-select --install"
  command -v ditto >/dev/null 2>&1 || fail "ditto is required."
  command -v shasum >/dev/null 2>&1 || fail "shasum is required."
  command -v zip >/dev/null 2>&1 || fail "zip is required."
  command -v unzip >/dev/null 2>&1 || fail "unzip is required."
  command -v perl >/dev/null 2>&1 || fail "perl is required."
  brew_install_if_missing node node
  brew_install_if_missing python3 python
  brew_install_if_missing spicetify spicetify-cli
  ensure_python_runtime
  local node_major
  node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
  (( node_major >= 22 )) || fail "Node.js 22 or newer is required for CDP readiness verification. Run: brew upgrade node"
}

spotify_version() {
  /usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "${INFO_PLIST}" 2>/dev/null ||
    defaults read "${INFO_PLIST}" CFBundleShortVersionString
}

latest_backup() {
  if [[ ! -d "${BACKUP_BASE}" ]]; then
    return
  fi
  find "${BACKUP_BASE}" -type f -name "Spotify.app.zip" -print 2>/dev/null | sort | tail -n 1
}

restore_backup() {
  local backup_path="${1:-}"
  [[ -n "${backup_path}" && -f "${backup_path}" ]] || fail "No Spotify.app backup is available under ${BACKUP_BASE}."
  command -v unzip >/dev/null 2>&1 || fail "unzip is required to validate the Spotify.app backup."
  case "${SPOTIFY_APP}" in
    /*/Spotify.app) ;;
    *) fail "Refusing to restore unexpected Spotify target: ${SPOTIFY_APP}" ;;
  esac
  unzip -tqq "${backup_path}" >/dev/null || fail "Spotify.app backup is invalid: ${backup_path}"
  echo "[Studify macOS] Restoring ${SPOTIFY_APP} from ${backup_path}"
  rm -rf -- "${SPOTIFY_APP}"
  ditto -x -k "${backup_path}" "$(dirname "${SPOTIFY_APP}")"
  [[ -d "${SPOTIFY_APP}" ]] || fail "Backup extraction did not restore ${SPOTIFY_APP}."
  echo "[Studify macOS] Spotify restored."
}

if [[ "${RESTORE}" == "true" ]]; then
  command -v ditto >/dev/null 2>&1 || fail "ditto is required to restore Spotify.app."
  restore_backup "$(latest_backup)"
  exit 0
fi

require_spotify
check_prerequisites
require_file "${LOCK_FILE}"
require_file "${BUILDER}"
require_file "${VERIFIER}"
require_file "${LOCAL_MEDIA_SERVER}"
require_file "${DOWNLOAD_SERVER}"

if [[ "${VERIFY_ONLY}" == "true" ]]; then
  echo "[Studify macOS] Prerequisites are ready."
  echo "Spotify: ${SPOTIFY_APP}"
  echo "Version: $(spotify_version)"
  echo "Media root: ${MEDIA_ROOT}"
  echo "Schema cache: ${PROFILE_STATE}"
  [[ -d "${PROFILE_STATE}" ]] || echo "Warning: copy the Windows studify-download-cache directory to ${PROFILE_STATE}" >&2
  exit 0
fi

mkdir -p "${MEDIA_ROOT}" "${WORKSPACE}" "${SERVICE_ROOT}" "${LOG_ROOT}" "${SPICETIFY_EXTENSION_DIR}"
[[ -d "${PROFILE_STATE}" ]] || fail "Copied schema-v3 profile state is missing: ${PROFILE_STATE}"
MEDIA_ROOT="$(cd "${MEDIA_ROOT}" && pwd -P)"
PROFILE_STATE="$(cd "${PROFILE_STATE}" && pwd -P)"

node "${BUILDER}" \
  --repo-root "${REPO_ROOT}" \
  --profile "${PROFILE}" \
  --media-root "${MEDIA_ROOT}" \
  --cache-root "${PROFILE_STATE}" \
  --output "${WORKSPACE}/studify.js" \
  --fixture-output "${WORKSPACE}/offline-fixtures.json" \
  --report-output "${RUNTIME_REPORT}" \
  --mode online

HELPER_FINGERPRINT="$(node -e 'const r=require(process.argv[1]);process.stdout.write(String(r.helperFingerprint||""))' "${RUNTIME_REPORT}")"
[[ -n "${HELPER_FINGERPRINT}" ]] || fail "Runtime builder did not produce a helper fingerprint."
APP_VERSION="$(spotify_version)"
SPOTX_COMMIT="$(node -e 'const r=require(process.argv[1]);process.stdout.write(String(r.commit||""))' "${LOCK_FILE}")"
SPOTX_SHA256="$(node -e 'const r=require(process.argv[1]);process.stdout.write(String(r.sha256||"").toLowerCase())' "${LOCK_FILE}")"
[[ -n "${SPOTX_COMMIT}" && -n "${SPOTX_SHA256}" ]] || fail "SpotX-Bash lock file is incomplete."

BASE_CURRENT="false"
HELPER_CURRENT="false"
if [[ -f "${INSTALL_STAMP}" ]]; then
  BASE_CURRENT="$(node -e '
    const fs=require("fs");
    const stamp=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
    process.stdout.write(String(stamp.spotifyVersion===process.argv[2] && stamp.spotxCommit===process.argv[3]));
  ' "${INSTALL_STAMP}" "${APP_VERSION}" "${SPOTX_COMMIT}" 2>/dev/null || printf 'false')"
  HELPER_CURRENT="$(node -e '
    const fs=require("fs");
    const stamp=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
    process.stdout.write(String(stamp.helperFingerprint===process.argv[2]));
  ' "${INSTALL_STAMP}" "${HELPER_FINGERPRINT}" 2>/dev/null || printf 'false')"
fi
if [[ "${REPATCH}" == "true" ]]; then
  BASE_CURRENT="false"
  HELPER_CURRENT="false"
fi
if [[ "${FAST}" == "true" && "${BASE_CURRENT}" != "true" ]]; then
  fail "--fast requires an existing matching SpotX-Bash/Spicetify base. Run once without --fast."
fi

BACKUP_PATH=""
MUTATION_STARTED="false"
COMPLETED="false"

on_error() {
  local status=$?
  local line="${1:-unknown}"
  trap - ERR
  echo "[Studify macOS] Failed at line ${line} (exit ${status})." >&2
  if [[ "${MUTATION_STARTED}" == "true" && "${COMPLETED}" != "true" && -n "${BACKUP_PATH}" && -f "${BACKUP_PATH}" ]]; then
    echo "[Studify macOS] Restoring the pre-run Spotify backup..." >&2
    restore_backup "${BACKUP_PATH}" || true
  fi
  exit "${status}"
}
trap 'on_error ${LINENO}' ERR

make_backup() {
  local binary_hash
  binary_hash="$(shasum -a 256 "${SPOTIFY_BINARY}" | awk '{print $1}')"
  local backup_dir="${BACKUP_BASE}/${APP_VERSION}-${binary_hash}"
  BACKUP_PATH="${backup_dir}/Spotify.app.zip"
  if [[ ! -f "${BACKUP_PATH}" ]]; then
    mkdir -p "${backup_dir}"
    echo "[Studify macOS] Backing up Spotify.app..."
    ditto -c -k --sequesterRsrc --keepParent "${SPOTIFY_APP}" "${BACKUP_PATH}"
    printf '{"version":"%s","binarySha256":"%s","createdAt":"%s","source":"%s"}\n' \
      "${APP_VERSION}" "${binary_hash}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${SPOTIFY_APP}" \
      > "${backup_dir}/metadata.json"
  fi
}

stop_spotify() {
  osascript -e 'tell application "Spotify" to quit' >/dev/null 2>&1 || true
  local attempts=0
  while pgrep -x Spotify >/dev/null 2>&1 && (( attempts < 20 )); do
    sleep 0.25
    attempts=$((attempts + 1))
  done
  if pgrep -x Spotify >/dev/null 2>&1; then
    pkill -TERM -x Spotify || true
    sleep 1
  fi
  pgrep -x Spotify >/dev/null 2>&1 && fail "Spotify did not stop."
  return 0
}

install_spotx_script() {
  local output="${WORKSPACE}/spotx-${SPOTX_COMMIT}.sh"
  local url="https://raw.githubusercontent.com/SpotX-Official/SpotX-Bash/${SPOTX_COMMIT}/spotx.sh"
  curl -fsSL "${url}" -o "${output}"
  local actual
  actual="$(shasum -a 256 "${output}" | awk '{print tolower($1)}')"
  [[ "${actual}" == "${SPOTX_SHA256}" ]] || fail "SpotX-Bash hash mismatch. Expected ${SPOTX_SHA256}, got ${actual}."
  chmod 700 "${output}"
  printf '%s\n' "${output}"
}

configure_spicetify() {
  spicetify config spotify_path "${SPOTIFY_RESOURCES}"
  spicetify config prefs_path "${SPOTIFY_PREFS}"
  spicetify config extensions studify.js
}

if [[ "${BASE_CURRENT}" != "true" || "${HELPER_CURRENT}" != "true" ]]; then
  make_backup
  MUTATION_STARTED="true"
  stop_spotify
  cp "${WORKSPACE}/studify.js" "${SPICETIFY_EXTENSION}"

  if [[ "${BASE_CURRENT}" != "true" ]]; then
    spicetify restore >/dev/null 2>&1 || true
    SPOTX_SCRIPT="$(install_spotx_script)"
    SPOTX_ARGS=(-B -d -P "$(dirname "${SPOTIFY_APP}")")
    if [[ "${PREMIUM}" == "true" ]]; then
      SPOTX_ARGS=(-B -d -p -P "$(dirname "${SPOTIFY_APP}")")
    fi
    echo "[Studify macOS] Applying pinned SpotX-Bash ${SPOTX_COMMIT}..."
    bash "${SPOTX_SCRIPT}" "${SPOTX_ARGS[@]}"
    configure_spicetify
    echo "[Studify macOS] Applying Spicetify API wrapper..."
    spicetify backup apply enable-devtools --no-restart
  else
    configure_spicetify
  fi

  echo "[Studify macOS] Applying Studify extension..."
  spicetify apply --no-restart
else
  echo "[Studify macOS] SpotX-Bash, Spicetify, and Studify fingerprints are unchanged; skipping archive writes."
fi

service_health_matches() {
  local health_url="$1"
  local expected_cache_root="$2"
  local expected_media_root="$3"
  local health_payload
  if ! health_payload="$(curl --noproxy '*' -g -fsS "${health_url}" 2>/dev/null)"; then
    return 1
  fi
  STUDIFY_SERVICE_HEALTH="${health_payload}" node -e '
    const path = require("path");
    const payload = JSON.parse(process.env.STUDIFY_SERVICE_HEALTH || "{}");
    const normalize = (value) => path.resolve(String(value || ""));
    const matches = payload.ok === true
      && normalize(payload.cacheRoot) === normalize(process.argv[1])
      && normalize(payload.localMediaRoot) === normalize(process.argv[2]);
    process.exit(matches ? 0 : 1);
  ' "${expected_cache_root}" "${expected_media_root}"
}

start_profile_service() {
  local name="$1"
  local pid_file="$2"
  local health_url="$3"
  local expected_cache_root="$4"
  local expected_media_root="$5"
  local process_marker="$6"
  shift 6
  if [[ -f "${pid_file}" ]]; then
    local existing_pid
    existing_pid="$(cat "${pid_file}" 2>/dev/null || true)"
    if [[ "${existing_pid}" =~ ^[0-9]+$ ]] && kill -0 "${existing_pid}" 2>/dev/null && service_health_matches "${health_url}" "${expected_cache_root}" "${expected_media_root}"; then
      echo "[Studify macOS] Reusing healthy ${name} service (PID ${existing_pid})."
      return
    fi
    if [[ "${existing_pid}" =~ ^[0-9]+$ ]] && kill -0 "${existing_pid}" 2>/dev/null; then
      local process_command
      process_command="$(ps -p "${existing_pid}" -o command= 2>/dev/null || true)"
      if [[ "${process_command}" == *"${REPO_ROOT}"* && "${process_command}" == *"${process_marker}"* ]]; then
        kill -TERM "${existing_pid}" 2>/dev/null || true
        sleep 0.5
      else
        fail "PID file ${pid_file} does not match the expected ${name} service; refusing to stop it."
      fi
    fi
  fi
  echo "[Studify macOS] Starting ${name} service..."
  nohup "$@" > "${LOG_ROOT}/${name}.stdout.log" 2> "${LOG_ROOT}/${name}.stderr.log" &
  local service_pid=$!
  printf '%s\n' "${service_pid}" > "${pid_file}"
  local attempt=0
  until service_health_matches "${health_url}" "${expected_cache_root}" "${expected_media_root}"; do
    if ! kill -0 "${service_pid}" 2>/dev/null; then
      tail -n 30 "${LOG_ROOT}/${name}.stderr.log" >&2 || true
      fail "${name} service exited before readiness."
    fi
    attempt=$((attempt + 1))
    (( attempt < 40 )) || fail "${name} service did not become ready at ${health_url}."
    sleep 0.25
  done
}

start_profile_service \
  "local-media" \
  "${SERVICE_ROOT}/local-media.pid" \
  "http://127.0.0.1:43879/health" \
  "${PROFILE_STATE}" \
  "${MEDIA_ROOT}" \
  "${LOCAL_MEDIA_SERVER}" \
  "${PYTHON_RUNTIME}" "${LOCAL_MEDIA_SERVER}" \
  --root "${MEDIA_ROOT}" \
  --port 43879 \
  --cache-root "${PROFILE_STATE}" \
  --repo-root "${REPO_ROOT}" \
  --python-exe "${PYTHON_RUNTIME}"

DOWNLOAD_ENV=(
  "STUDIFY_DOWNLOAD_CACHE_ROOT=${PROFILE_STATE}"
  "STUDIFY_LOCAL_MEDIA_ROOT=${MEDIA_ROOT}"
  "DOWNLOAD_HANDLE_PORT=8000"
  "DOWNLOAD_HANDLE_HOST=::1"
)
if command -v sldl >/dev/null 2>&1; then
  DOWNLOAD_ENV+=("STUDIFY_SLDL_BIN=$(command -v sldl)")
fi
start_profile_service \
  "download-handle" \
  "${SERVICE_ROOT}/download-handle.pid" \
  "http://[::1]:8000/health" \
  "${PROFILE_STATE}" \
  "${MEDIA_ROOT}" \
  "${DOWNLOAD_SERVER}" \
  env "${DOWNLOAD_ENV[@]}" node "${DOWNLOAD_SERVER}"

stop_spotify
if [[ "${BACKGROUND_LAUNCH}" == "true" ]]; then
  echo "[Studify macOS] Launching Spotify online in the background with CDP on port ${REMOTE_DEBUG_PORT}..."
  open -g -na "${SPOTIFY_APP}" --args \
    "--remote-debugging-port=${REMOTE_DEBUG_PORT}" \
    "--remote-allow-origins=http://127.0.0.1:${REMOTE_DEBUG_PORT}" \
    "--disable-background-timer-throttling" \
    "--disable-backgrounding-occluded-windows" \
    "--disable-renderer-backgrounding"
else
  echo "[Studify macOS] Launching Spotify online in the foreground with CDP on port ${REMOTE_DEBUG_PORT}..."
  open -na "${SPOTIFY_APP}" --args \
    "--remote-debugging-port=${REMOTE_DEBUG_PORT}" \
    "--remote-allow-origins=http://127.0.0.1:${REMOTE_DEBUG_PORT}"
fi

node "${VERIFIER}" \
  --port "${REMOTE_DEBUG_PORT}" \
  --fingerprint "${HELPER_FINGERPRINT}" \
  --timeout-ms 45000 \
  --output "${READINESS_REPORT}"

node -e '
  const fs=require("fs");
  const output=process.argv[1];
  const payload={
    schemaVersion:1,
    installedAt:new Date().toISOString(),
    spotifyVersion:process.argv[2],
    spotxCommit:process.argv[3],
    helperFingerprint:process.argv[4],
    spotifyApp:process.argv[5],
    mediaRoot:process.argv[6]
  };
  fs.mkdirSync(require("path").dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(payload,null,2)+"\n");
' "${INSTALL_STAMP}" "${APP_VERSION}" "${SPOTX_COMMIT}" "${HELPER_FINGERPRINT}" "${SPOTIFY_APP}" "${MEDIA_ROOT}"

COMPLETED="true"
MUTATION_STARTED="false"

cat <<EOF

[Studify macOS] Ready.
Spotify:       ${SPOTIFY_APP}
Profile:       ${PROFILE}
Media root:    ${MEDIA_ROOT}
Schema cache:  ${PROFILE_STATE}
Fingerprint:   ${HELPER_FINGERPRINT}
Readiness:     ${READINESS_REPORT}

Manual acceptance:
  1. Open Home while Online.
  2. Press the visible Studify Offline toggle.
  3. Confirm Spotify's centered native offline viewport appears.
  4. Open a prepared playlist and confirm downloaded rows are active.
  5. Play a downloaded row and then the playlist-header button.
  6. Verify artwork, metadata, progress, Next/Previous, Shuffle, and both Repeat modes.
  7. Return Online and confirm playback is not forcibly rebuilt or stopped.

Restore command:
  bash ./scripts/Start-SpotXLab-Mac.sh --restore
EOF
