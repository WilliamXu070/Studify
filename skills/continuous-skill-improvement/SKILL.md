---
name: continuous-skill-improvement
description: Create a focused skill-update agent after a bug fix, implementation insight, or repo-specific workflow lesson should be preserved for future Studify agents. Use before final response when work reveals a reusable pattern that can improve future accuracy.
---

# Continuous skill improvement

Use this before final response when the current task solved a new bug, exposed a brittle assumption, found a better probing method, or revealed a repo-specific implementation rule.

## Agent to create

Create a temporary Documentation / Coordination Agent whose only job is to update the most relevant existing skill with the reusable lesson.

The agent must:

1. Identify the one skill most associated with the insight.
2. Add or update one compact example in that skill.
3. Keep the example to no more than two high-level sentences.
4. Mention the problem and the solution or insight.
5. Include the key applied point that would help the next agent choose the right path faster.

## When to update

Update a skill when:

- A bug was fixed in a way that reveals a repeatable failure pattern.
- A test or probe found a better way to verify behavior.
- A workflow constraint prevented a bad implementation path.
- A repo-specific command, mode, fixture, or runtime detail mattered to the solution.

Do not update a skill when the lesson is generic, obvious, or already covered.

## Example shape

```text
Example: Playlist icon cache seeding
Problem: Online Spotify can render playlist artwork later than Studify startup, so a UI test that requires immediate cache entries is flaky.
Insight: Assert the cache is installed and URL-only, then require captured artwork only when visible playlist artwork exists in the rendered UI.
```

## Execution rule

The details of the skill edit are up to the updating agent, but the result must be small, practical, and tied to a real solved problem from the current task.
