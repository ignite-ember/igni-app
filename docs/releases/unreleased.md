# Unreleased

What is merged on main since the last release. At the release it moves into `docs/releases/v<version>.md`.

## What changed

### The files panel follows the project

**A folder made in the terminal shows in the files panel within a second or two.** This also covers a file written
by the agent or by an upload, and a deletion. Before, the panel read the project's files once when it opened. In
Cloud mode it never saw a change made inside the VM until the chat was opened again.

- The panel fetches the list again when igni pushes `files_changed`. A burst of pushes becomes one fetch, and the
  tree keeps showing the last list until the new one arrives. It also fetches again when the window comes back into
  view.
- Empty folders show in the tree, from `complete_files`' `directories`. You can browse into them.
- Needs the igni-core that sends `files_changed`. With an older igni, the panel works as before.
