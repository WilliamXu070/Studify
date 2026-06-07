# Icon reference probe

This probe opens the SpotX lab Spotify UI, installs a temporary click listener, and records icon references from the elements you click.

It is intended for rebuilding Studify offline UI with the same icons and visual assets as the live Spotify UI.

## Run

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\platform\runner\Record-IconReferenceProbe.ps1 -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online
```

Click the icons or images you want to capture, then press `Ctrl+K` inside the Spotify window to stop and export.

To automatically click the visible play/pause control twice and export after you press `Ctrl+K`, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\platform\runner\Record-IconReferenceProbe.ps1 -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -AutoClickPlaybackControls -StopAfterSeconds 2
```

To capture memory while interacting, add:

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\platform\runner\Record-IconReferenceProbe.ps1 -Profile default -RemoteDebugPort 9223 -Online -StudifyHelper -StudifyInitialMode online -TrackMemory -MemorySampleIntervalMs 1000 -MemoryTopProcesses 20
```

- `-TrackMemory` enables per-process memory sampling during interaction.
- `-MemorySampleIntervalMs` controls sample cadence (minimum enforced is 250ms).
- `-MemoryTopProcesses` controls how many top memory-consuming processes are recorded per sample.

## Output

Artifacts are written under:

```text
tests/platform/artifacts/icon-reference-probe/
```

The runner writes:

- `icon-reference-records-*.json`
- `icon-reference-records-*.jsonl`
- `icon-reference-summary-*.json`
- `icon-reference-memory-samples-*.jsonl`
- `icon-reference-memory-summary-*.json`
- `icon-reference-final-*.png`

## What each click records

Each record includes:

- clicked target selector, attributes, text, and bounding box
- owner button/link/role context
- inline SVG `viewBox`, `path d`, fill/stroke, and SVG outer HTML
- image `src`, `srcset`, natural size, and alt text
- CSS `background-image`, `mask-image`, `-webkit-mask-image`, pseudo-element content, and extracted URLs
- related links and ancestor context
- viewport URL, title, size, and device scale

## Notes

Spotify often renders icons as inline SVGs, not separate files. When no file location exists, use the recorded SVG `path d` and `viewBox` as the offline reference.

For album art and playlist cover assets, use the captured image `src` or `srcset` fields.
