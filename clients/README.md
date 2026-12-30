# igni GUI clients

One shared web UI, served as the web client and hosted by one thin native
shell. Both speak igni-core's FE↔BE protocol over a loopback WebSocket.

```
                       ┌──────────────────────────────┐
                       │   python -m igni_core.backend │
                       │   --ws-port 0                 │
                       └──────────────┬───────────────┘
                                      │ ws://127.0.0.1:<port>
                     ┌────────────────┴────────────────┐
                     │                                 │
            ┌────────┴───────┐                ┌────────┴───────┐
            │  tauri/        │                │  browser tab   │
            │  native window │                │  (web client)  │
            └────────┬───────┘                └────────┬───────┘
                     └────────────────┬────────────────┘
                                      │
                              ┌───────┴────────┐
                              │  web/          │
                              │  React chat UI │
                              └────────────────┘
```

- **web/** — React + Vite + TypeScript. The chat (streaming, activity groups,
  tool and command cards, team and workflow forms, approvals), the sidebar of
  chats and scheduled runs, the files and terminal dock, the pages (Agents,
  Skills, Workflows, MCPs, Extensions, Plugins, Scheduled tasks, Hooks,
  Context and the rest), notifications and the Local/Cloud switch. The WS URL
  comes from `?ws=` (set by the Tauri shell), else the dev port.
  `?demo=gallery` draws every component the app uses.
- **tauri/** — the Tauri v2 desktop app: installs and supervises the backend,
  opens the UI, relays the cloud connection, updates itself. See
  [tauri/README.md](tauri/README.md).
- **mobile/** — igni mobile: the same web UI in a Capacitor shell for iOS and
  Android. Below 600 px the web UI lays itself out for a phone. See
  [mobile/README.md](mobile/README.md).

The VS Code and JetBrains plugins that used to live here were dropped
(D19); they are in the git history.

On Cloud, the shell runs only an account-only backend on this computer
(`--account-only`, for the sign-in and the group's policy) and relays the
window to igni in the cloud workspace; files, terminals and settings then come
from the workspace.
A person may keep several cloud spaces, each a machine with chats of its own;
the composer dock's menu picks, makes, renames and deletes them under Cloud.

The release notes in [`docs/releases/`](../docs/releases/) say what each
version changed. The verification log that used to be kept in
`web/FEATURE_STATUS.md` is a June 2026 snapshot and is not kept up to date.
