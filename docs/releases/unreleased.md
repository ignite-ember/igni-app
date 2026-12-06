# Unreleased

What is merged on main since the last release. At the release it moves into `docs/releases/v<version>.md`.

## What changed

### A run that fails with `run_error` counts as failed

**A run that dies on a rate limit (429) or a dropped model connection now shows as failed** on the organisation's
own collector, with `error.type` = `run_error`. Before, only a run ending in an `error` frame was marked failed, so
the "Runs per minute and how they failed" panel of igni server's App sessions dashboard never showed these runs.
The frame's text is never recorded. An approval whose resumed run ends this way is failed the same way.
