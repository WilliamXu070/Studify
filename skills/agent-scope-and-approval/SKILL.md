# Agent scope and approval skill

Use before any code or documentation edit in this repository.

## Mandatory behavior

Follow `AGENTS.md`.

Before editing, return a scoped plan with:

```text
Task summary
Agent identity
Isolated directory
Exact files to modify
Exact files to create
Exact directories to create
No-touch list
Risk notes
Approval request
```

## Registry

Read and update:

```text
library.json
```

Use stable agent IDs like:

```text
agent__031
```

Use task labels like:

```text
task___short_description
```

## No-touch defaults

Do not touch unless explicitly approved:

```text
labs/spotx-lab/workspace/*
tests/platform/artifacts/*
downloaded Spotify binaries
logs
screenshots
recordings
node_modules
dist
build
coverage
```

## Completion

At the end, update the current `library.json` entry to:

```text
completed
```

or:

```text
blocked
```

## If scope changes

Stop and ask for approval before editing additional files.
