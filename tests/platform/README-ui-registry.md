# Spotify UI registry extraction

This registry captures the real Spotify DOM, styles, bounding boxes, and icons so Studify offline UI can match Spotify instead of approximating row spacing, playlist headers, sidebars, right panels, and bottom player controls by hand.

## Run

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-platform.ps1 -Flow studify-ui-register-extract-online -Profile default -RemoteDebugPort 9230 -Online -StudifyHelper -StudifyInitialMode online -ArtifactsDir .\tests\platform\artifacts\spotify-ui-registry-online
```

## Output

The primary artifact is:

```text
tests/platform/artifacts/<run>/spotify-ui-registry-online.json
```

The flow also saves screenshots before and after extraction.

## What is captured

- App shell, top chrome, left library panel, playlist items, center playlist page, playlist hero, playlist controls, track header, track rows, right info panel, bottom player, now-playing widget, center controls, progress bar, and right controls.
- Bounding boxes, computed layout styles, typography, colors, spacing, grid/flex data, attributes, child summaries, and visible text.
- Icons from SVG, image, and Encore icon nodes, including bounds, colors, image sources, SVG path data, and parent component placement.

## How to use

Compare the online registry to Studify offline UI before changing runtime code. If row spacing is wrong, use `components.playlistTrackRows[0].box`, `style.gridTemplateColumns`, child boxes, and icon boxes as the target contract.

Do not commit large per-run artifacts unless explicitly requested. Keep `spotify-ui-registry.example.json` small and representative.
