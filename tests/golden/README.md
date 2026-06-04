# Golden flow tests

These are the mandatory regression flows from AGENTS.md.

- Play a song
- Pause/resume
- Skip next
- Queue remains stable
- Open playlist without starting playback
- Click playlist play icon starts playlist
- Repeat one song works
- Cached playlist songs render correctly
- Download button does not affect playback

Keep one automated test per flow under `tests/unit/js` or a matching integration test type.

Each flow now has:
- one deterministic flow spec in `tests/platform/flows/`
- suite coverage in `tests/platform/suites/golden-flows.json` under `requiredFlowIds`
- matching integration test coverage in `tests/unit/js/golden-flow-regression.test.js`

Run:

```powershell
node --test tests/unit/js/golden-flow-regression.test.js
```

Note: `download-button-does-not-affect-playback` is expected to fail today when the UI flow is not wired correctly; it should remain red until fixed.
