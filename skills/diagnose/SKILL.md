---
name: diagnose
description: Pure debugging workflow for code-first root cause analysis. Use when the main agent must create a temporary diagnose agent to trace an issue through repo code, caches, resolvers, fallbacks, persistence paths, tests, or runtime glue and return a concise summary of the cause, recoverability, and recommended fix direction before editing files.
---

# Diagnose

## Overview

Use this skill to create a diagnose agent whose job is to explain why the issue is happening from code, not to patch it immediately. The diagnose agent reads the relevant code paths, identifies the failing assumption, and returns a compact summary to the main agent with the root cause, what can be recovered, and how to solve it.

## Diagnose Agent Workflow

1. Restate the symptom in one sentence.
2. Identify the likely data path or control path to trace.
3. Read the code that produces the state.
4. Read the code that persists the state.
5. Read the code that resolves or renders the state later.
6. Find the first place where identity, fallback, cache, or mode assumptions diverge.
7. Stop and summarize the root cause before proposing edits.

## Investigation Rules

- Prefer code reading and narrow search before running broad commands.
- Trace every source that can feed the visible bug, not only the first cache you see.
- Distinguish capture-time identity from render-time identity.
- Treat silent fallback behavior as suspicious until proven safe.
- Diagnose fail-open paths explicitly.
- Return the recovery plan separately from the code fix plan.
- Do not change files while using this skill unless the main agent explicitly switches from diagnosis to implementation.

## What To Read

Read the smallest set of files that can answer these questions:

1. Where does the observed state originate?
2. How is it keyed or identified?
3. Where is it persisted?
4. How is it looked up later?
5. What fallback happens when lookup fails?
6. What test already covers part of this path?

For Studify issues this often means reading some combination of:

- interceptor code
- capture/persistence code
- backend resolver code
- offline shell/render code
- unit tests that encode key assumptions
- launch/reset scripts when stale state is part of the symptom

## Output Contract

The diagnose agent should return a short report with these parts:

1. `Issue class`
   Example: identity bug, persistence bug, fail-open fallback, stale sidecar data, startup ordering bug.
2. `Root cause`
   The first concrete code decision that makes the wrong behavior possible.
3. `Evidence`
   File references and the key branch, key derivation, or fallback line that proves it.
4. `Recoverability`
   Whether bad state can be cleared or whether data is structurally corrupted.
5. `Fix direction`
   High-level solution shape, not a patch diff.
6. `Regression shape`
   The narrow test that should prevent recurrence.

## Good Summary Shape

Use concise statements like:

- "This is a playlist identity bug, not a rendering bug."
- "The selected playlist fails to resolve cleanly, then the resolver falls back to the first cached playlist."
- "The state is recoverable by clearing the stale persisted cache once the keying bug is fixed."

## Example

Example prompt:

`Diagnose why offline mode shows the wrong playlist after downloading primaryCachedPlaylist and secondaryCachedPlaylist. Read code only, find the root cause, and return the recovery path plus fix direction.`

Example diagnosis:

- Issue class: playlist identity bug with fail-open fallback.
- Root cause: capture and resolution use unstable keys for special pages like Liked Songs, then offline resolution falls back to the first cached playlist instead of failing closed.
- Evidence: `downloadInterceptor.js` derives URI only from `/playlist/<id>`, `playlistScrollCapture.js` keys by `uri || href || name`, `offlineShell.js` reads sidebar playlist links differently, and `backendClient.js` resolves `playlists[resolvedKey] || firstObjectValue(playlists)`.
- Recoverability: existing mixed state can be cleared once the stale cache or sidecar files are reset.
- Fix direction: assign stable pseudo-keys for special pages, use identical key derivation across capture and render paths, and remove the fail-open playlist fallback.
- Regression shape: cache two different playlists, resolve each explicitly, and assert unknown selection returns unavailable instead of another playlist.

## Continuous Improvement

If the diagnosis reveals a reusable repo lesson, update the most relevant skill with a two-sentence example using `skills/continuous-skill-improvement/SKILL.md`.
