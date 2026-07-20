# Studify tests

- `unit/`: JavaScript, Python, and PowerShell contracts.
- `platform/flows/`: the 16 authored UI flows.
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

Platform flows launch with `-Online -StudifyHelper -StudifyInitialMode online`. Playlist steps use `primaryCachedPlaylist` or `secondaryCachedPlaylist`, resolved from the selected lab profile before Spotify starts.
