# Agent scope and approval skill

Use before any code or documentation edit in this repository.

## Mandatory behavior

Follow `AGENTS.md`.

Before editing, return a scoped plan with:

```text
Modify
Create
Proposed approach
```

Keep each proposed approach item to one short technical sentence.

Do not print routine agent identity, isolated directory, no-touch, risk, registry, or approval-request boilerplate unless a real blocker, file conflict, scope expansion, or unusual risk must be surfaced.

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
