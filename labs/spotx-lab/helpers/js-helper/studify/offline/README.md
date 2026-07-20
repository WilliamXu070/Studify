# Studify Native Offline Runtime

Studify keeps Spotify's mounted UI and adds behavior through focused adapters:

- `core/lifecycle.js`: online/offline transitions and cleanup.
- `core/routingState.js`: selected playlist and route state.
- `playback/playbackCoordinator.js`: local queue and audio coordination.
- `media/mediaBridge.js`: Media Session and Windows bridge synchronization.
- `components/nativePlaylistRowsAdapter.js`: native row selection and activation.
- `components/nativeBottomPlayerAdapter.js`: native transport and slider ownership.
- `components/nativeSurfaceAdapters.js`: native sidebar and right-panel metadata.

Missing required native surfaces are readiness failures. This runtime must not create
playlist, player, sidebar, home, or right-panel replacements.
