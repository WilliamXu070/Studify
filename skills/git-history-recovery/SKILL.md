# Git history recovery skill

Use when the user asks to recover previous Studify behavior or compare against earlier implementations.

## Relevant commits seen in this repo

```text
5f9dda1 Add SpotX lab playlist seed cache
2eb2fdc Add Studify offline library storage adapter
1820927 checkpoint: preserve current integration state before base-spotx reset
22ee2fe add testing platform and lab launch scripts to base branch
```

## Common commands

List history for relevant files:

```powershell
git log --oneline --decorate --all -- <path1> <path2>
```

Read old file:

```powershell
git show <commit>:<path>
```

Search old tree:

```powershell
git ls-tree -r --name-only <commit> | Select-String -Pattern "studify|offline|playlist|fixture"
```

## Old architecture notes

`5f9dda1` introduced playlist seed capture.

`2eb2fdc` introduced normalized offline library concepts:

```text
library.playlists
library.tracks
library.playlistTracks
library.downloads
indexes.defaultPlaylistKey
```

Old runtime resolved playlist by:

```text
direct key
Spotify playlist URI/URL
normalized playlist name
```

## Rule

Use git history for reference only. Do not restore old files wholesale unless explicitly requested; adapt the stable idea into the current cleaner architecture.
