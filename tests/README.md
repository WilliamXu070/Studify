# Studify tests

- `unit/`: JavaScript, Python, and PowerShell contracts.
- `platform/flows/`: authored semantic UI flows, including native connectivity control comparisons.
- `platform/suites/`: smoke, production, feature, and diagnostic suite manifests.
- `run-platform.ps1`: one online-first flow with profile alias preflight and run metadata.
- `run-golden-suite.ps1`: a suite runner; defaults to `golden-production`.

Run static golden contracts:

```powershell
node --test tests/unit/js/golden-flow-contract.test.js tests/unit/js/golden-flow-regression.test.js
```

Run a platform suite:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\run-golden-suite.ps1 -Suite smoke-online
```

Open the manual development/testing workflow:

```powershell
Invoke-Item .\tests\MANUAL-TESTING.md
```

Platform acceptance launches online and enters Spotify-scoped offline connectivity through the visible Studify toggle. Home must show Spotify's centered native Offline viewport. Playback flows use only pre-persisted schema-v3 mappings and genuine audio under `C:\Users\William\Desktop\Spotify`; they never synchronize, scan, reconcile, download, or generate media. Routine flow edits use `run-platform.ps1 -Attach`; routine helper edits use `scripts/Start-SpotXLab-Dev.ps1`.
