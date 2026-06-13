# Studify Offline Shell Components

This folder is the migration target for markup and styling currently embedded in `offlineShell.js`.

Migration rules:

1. Move one component per loop.
2. Test the migrated component before moving another one.
3. Preserve the current DOM contract and data attributes unless a later plan explicitly changes them.
4. Keep behavior orchestration in `offlineShell.js` until the component migration is verified.
5. Put component markup helpers under `components/` and matching CSS under `styles/`.

Initial component order:

1. Bottom player.
2. Right panel.
3. Playlist rows.
4. Playlist page shell.
5. Offline home.
