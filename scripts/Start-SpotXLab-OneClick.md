# One-Click SpotX Launcher

For normal Studify runtime testing, use the production one-click entrypoint directly:

- `.\scripts\Start-SpotXLab-OneClick.ps1 -Profile default -Online -StudifyHelper -StudifyInitialMode online`

Set `STUDIFY_LOCAL_MEDIA_ROOT` or pass `-LocalMediaRoot` when cached audio is not under the current user's `Desktop\Spotify` folder.

Use this command:

- `.\scripts\Start-SpotXLab-OneClick.bat [profile] [spotify-source] [mode]`

Example:

- `.\scripts\Start-SpotXLab-OneClick.bat default "%APPDATA%\Spotify"`
- `.\scripts\Start-SpotXLab-OneClick.bat default "%APPDATA%\Spotify" repatch`
- `.\scripts\Start-SpotXLab-OneClick.bat default "%APPDATA%\Spotify" recreate`
- `.\scripts\Start-SpotXLab-OneClick.bat default "%APPDATA%\Spotify" online`
- `.\scripts\Start-SpotXLab-OneClick.bat default "%APPDATA%\Spotify" cleanup`

What it does:

1. Uses a persistent lab workspace at `labs\spotx-lab\workspace\<profile>\spotify`.
2. Runs the SpotX patcher only when needed (first run or missing workspace), or when `repatch` / `recreate` is used.
3. Blocks network access for only the lab `Spotify.exe` with temporary Windows Firewall rules.
4. Launches `Spotify.exe` from the workspace with lab-local app data.

Modes:

- `repatch`: re-run SpotX patching against the existing workspace.
- `recreate`: delete and recreate the workspace from source.
- `online`: launch the lab without firewall isolation.
- `cleanup`: remove the lab firewall rules for the profile.

Offline behavior:

- Default launch requires an elevated terminal because Windows Firewall rules need admin rights.
- Firewall rules are scoped to `labs\spotx-lab\workspace\<profile>\spotify\Spotify.exe`.
- Use `cleanup` from an elevated terminal to remove stale lab firewall rules.

Offline library:

- The authoritative schema-v3 cache is under `labs\spotx-lab\state\<profile>\studify-download-cache`.
- Real audio defaults to `%USERPROFILE%\Desktop\Spotify`; pass `-LocalMediaRoot` to override it.
- Import an existing Desktop library once with:
  `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Import-StudifyDesktopLibrary.ps1 -Profile default -LocalMediaRoot "$env:USERPROFILE\Desktop\Spotify"`
- Offline entry never scans files, reconciles media, runs `ffprobe`, or generates samples. It only changes Spotify connectivity and uses persisted schema mappings.
- Use `Start-SpotXLab-Dev.ps1` for helper edits. Do not run `repatch` in the normal development loop.

UI state probe:

- Launch the lab with DevTools enabled:
  `.\scripts\Start-SpotXLab-OneClick.ps1 -Profile default -SpotifySourcePath "$env:APPDATA\Spotify" -ClientOffline -Probe -RemoteDebugPort 9223`
- Capture the current Spotify UI state:
  `.\scripts\Get-SpotXLabUiStateProbe.ps1 -Profile default -RemoteDebugPort 9223`
- Probe files are written to `labs\spotx-lab\workspace\<profile>\ui-state-probes`.
- The probe captures route, visible rows, buttons, disabled/playability attributes, React props, storage key names, and `window.__spotxOfflineFixtureReport`.
- Storage values are redacted by default; pass `-IncludeStorageValues` only when you intentionally need them.

Do not invoke upstream `run.ps1` directly. The one-click launcher validates and adapts a temporary copy before running SpotX.

If you want one physical icon, create a shortcut to:

- `%USERPROFILE%\Desktop\Projects\Studify_App\scripts\Start-SpotXLab-OneClick.bat`
