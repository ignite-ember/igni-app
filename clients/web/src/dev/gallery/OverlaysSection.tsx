/**
 * Overlays: what opens over the window — toasts, the notifications
 * sheet, dialogs, the sign-in wall, the file viewer, the side dock and
 * the file preview. Each is drawn inside a stage that holds its
 * `position: fixed`, so it covers the stage instead of the page.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import type { ModelToast } from "../../clientState";
import { FilePreview } from "../../components/FilePreview";
import { HostDialog } from "../../components/HostDialog";
import { LoginDialog } from "../../components/LoginDialog";
import { NotificationsPanel } from "../../components/NotificationsPanel";
import { DirectoryPicker } from "../../components/panels/DirectoryPicker";
import { InfoPanel } from "../../components/panels/InfoPanel";
import { FileNavigator } from "../../components/pages/files/FileNavigator";
import { FileViewer } from "../../components/pages/files/FileViewer";
import { ImageZoomView } from "../../components/pages/files/ImageZoomView";
import type { FileBytes } from "../../components/pages/files/useFileBytes";
import type { FileContents } from "../../components/pages/files/useFileContents";
import { useFilesSession } from "../../components/pages/files/useFilesSession";
import { SideDock } from "../../components/SideDock";
import { SignedOutApp } from "../../components/SignedOutApp";
import { SignInWall } from "../../components/SignInWall";
import { useTerminals } from "../../components/terminal/useTerminals";
import { Toasts } from "../../components/Toasts";
import { UpdatePrompt } from "../../components/UpdatePrompt";
import { WorkspaceTrustDialog } from "../../components/WorkspaceTrustDialog";
import type { FloorNotification } from "../../notifications/model";
import { NotificationActions } from "../../notifications/notificationActions";
import type { IgniClient } from "../../protocol/client";
import type { ServerMessage } from "../../protocol/messages";
import { PICTURES } from "../AttachmentsDemo";
import sampleUrl from "../fixtures/zoom-sample.png";
import { APPROVALS, CHATS, PAGES, ROWS, TOASTS, UPDATE, floorClient } from "../NotificationsDemo";
import { fixtureClient } from "./fixtureClient";
import { GalleryGroup, GalleryItem, GallerySection, OverlayStage } from "./kit";

const NOOP = () => {};
const PROJECT = "/work/igni";

// ── Notifications ───────────────────────────────────────────────────

/** What a notification reaches, as NotificationsDemo builds it. */
const ACTIONS = new NotificationActions(
  {
    chats: CHATS,
    states: { of: () => ({ activity: "idle", unread: false }) },
    currentChat: "ebbc7eff",
    approvals: APPROVALS,
    pages: {
      has: (kind) => kind in PAGES,
      label: (kind) => PAGES[kind] ?? null,
      routeLabel: (kind) => PAGES[kind] ?? null,
    },
    update: UPDATE,
  },
  { openChat: NOOP, openPage: NOOP, showUpdate: NOOP },
);

/** The demo's toasts, and the two categories it has none of. */
const ALL_TOASTS: ModelToast[] = [
  ...TOASTS,
  {
    id: "t8",
    text: "Ada Lovelace mentioned you",
    kind: "info",
    category: "people",
    body: "Can you take a look at the gateway retry logic?",
  },
  { id: "t9", text: "Copied to the clipboard", kind: "info", body: "The session link is ready to paste." },
];

/** A toast stack in its categories' looks. A toast leaves after eight
 *  seconds; here the stack then comes back, so it stays to be looked at. */
function ToastStack({ toasts }: { toasts: ModelToast[] }) {
  const [round, setRound] = useState(0);
  return (
    <OverlayStage height={toasts.length * 112 + 40}>
      {/* The stack measures the window's first composer to rise above
          it; the gallery's composers are elsewhere on the page, so the
          stack is pinned to its stage's corner instead. */}
      <style>{".gallery-toast-pin .toasts { --toasts-bottom: 16px !important; }"}</style>
      <div className="gallery-toast-pin">
        <Toasts key={round} items={toasts} actions={ACTIONS} onDismiss={() => setRound((r) => r + 1)} />
      </div>
    </OverlayStage>
  );
}

const EMPTY_FLOOR = floorClient([] as FloorNotification[]);
const FLOOR = floorClient(ROWS);

// ── Files ───────────────────────────────────────────────────────────

const SERVER_PY = `"""The app's entry point."""

from fastapi import FastAPI

from igni.middleware.rate_limit import RateLimitMiddleware
from igni.routes import auth_router


def create_app() -> FastAPI:
    app = FastAPI(title="igni", version="0.9.2")
    app.add_middleware(RateLimitMiddleware, default_per_minute=60)
    app.include_router(auth_router)
    return app


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(create_app(), port=8080)
`;

const README_MD = `# igni-app

The desktop and web client for **igni**.

## Getting started

1. \`npm ci\` in \`clients/web\`
2. \`npm run dev\`
3. Open the gallery at \`?demo=gallery\`

| Command | What it does |
| --- | --- |
| \`npm test\` | the unit tests |
| \`npm run build\` | the production bundle |

> Everything the app draws is in \`src/components\`.
`;

/** A one-page PDF, as its bytes would arrive base64-encoded. */
const PDF = btoa(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n" +
    "4 0 obj<</Length 52>>stream\nBT /F1 24 Tf 40 100 Td (Q3 report - igni) Tj ET\nendstream endobj\n" +
    "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n" +
    "trailer<</Root 1 0 R>>\n%%EOF",
);

const PROJECT_FILES = [
  "README.md",
  "package.json",
  "src/server.py",
  "src/middleware/rate_limit.py",
  "src/routes/auth.py",
  "docs/Q3-report.pdf",
  "docs/shot-harbour.png",
  "tests/test_rate_limit.py",
];

const TEXT_FILES: Record<string, string> = {
  "README.md": README_MD,
  "src/server.py": SERVER_PY,
  "package.json": '{\n  "name": "igni-app",\n  "private": true,\n  "version": "0.9.2"\n}\n',
};

const NO_BYTES: FileBytes = { path: "", data: "", mediaType: "", size: 0 };
const NO_FILE: FileContents = { path: "", contents: "", size: 0, language: "" };
const fileOf = (path: string): FileContents => ({
  path,
  contents: TEXT_FILES[path] ?? "",
  size: (TEXT_FILES[path] ?? "").length,
  language: "",
});

/** The viewer on one file, at a fixed height, the way the dock frames it. */
function Viewer({ path, bytes = NO_BYTES }: { path: string; bytes?: FileBytes }) {
  const scrollMemory = useMemo(() => new Map<string, number>(), []);
  return (
    <div className="files-layout" style={{ height: 320, display: "flex" }}>
      <div className="files-viewer-wrap">
      <FileViewer
        path={path}
        file={bytes.data ? NO_FILE : fileOf(path)}
        loading={false}
        error=""
        bytes={bytes}
        bytesLoading={false}
        bytesError=""
        wordWrap={false}
        tabSize={4}
        renderMarkdown
        empty="Pick a file to read it here."
        scrollMemory={scrollMemory}
        onOpenFile={NOOP}
      />
      </div>
    </div>
  );
}

function NavigatorSample() {
  const [value, setValue] = useState("src/");
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div style={{ height: 260, display: "flex", flexDirection: "column" }}>
      <FileNavigator
        paths={PROJECT_FILES}
        total={PROJECT_FILES.length}
        loading={false}
        error=""
        value={value}
        onChange={setValue}
        onOpenFile={NOOP}
        activePath="src/server.py"
        inputRef={inputRef}
      />
    </div>
  );
}

/** The backend the dock reads: the project index, the files, and a
 *  shell that prints a short session once it opens. */
function dockClient(): IgniClient {
  const listeners = new Set<(m: ServerMessage) => void>();
  const push = (data: string) => {
    const m = { type: "push_notification", channel: "terminal_output", payload: { terminal_id: "gallery-term", data } };
    for (const fn of listeners) fn(m as unknown as ServerMessage);
  };
  const client = fixtureClient({
    complete_files: { matches: PROJECT_FILES, total: PROJECT_FILES.length },
    read_file: (args: Record<string, unknown>) => {
      const path = String(args.path);
      return { path, contents: TEXT_FILES[path] ?? "", size: (TEXT_FILES[path] ?? "").length, language: "" };
    },
    terminal_open: () => {
      setTimeout(
        () =>
          push(
            "\x1b[32migni\x1b[0m:\x1b[34m~/work/igni\x1b[0m$ npm test\r\n" +
              " \x1b[32m✓\x1b[0m src/theme.test.ts (14 tests) 38ms\r\n" +
              " \x1b[32m✓\x1b[0m src/components/Button.test.tsx (9 tests) 112ms\r\n\r\n" +
              " Test Files  2 passed (2)\r\n" +
              "\x1b[32migni\x1b[0m:\x1b[34m~/work/igni\x1b[0m$ ",
          ),
        300,
      );
      return { terminal_id: "gallery-term", shell: "zsh", cwd: PROJECT };
    },
  });
  client.onEvent = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  return client;
}

/** The dock as App draws it, beside an empty chat column. */
function DockSample({ terminal }: { terminal: boolean }) {
  const client = useMemo(dockClient, []);
  const session = useFilesSession(PROJECT);
  const terminals = useTerminals(client, true);
  const { open } = session;
  useEffect(() => {
    open("README.md");
    open("src/server.py");
  }, [open]);
  return (
    <OverlayStage height={terminal ? 620 : 420}>
      <div className="shell">
        <div className="main" style={{ background: "var(--bg)" }} />
        <SideDock
          client={client}
          connected
          filesSession={session}
          terminals={terminals}
          filesOpen
          terminalOpen={terminal}
          onCloseFiles={NOOP}
          onCloseTerminal={NOOP}
        />
      </div>
    </OverlayStage>
  );
}

/** The modal drawer is 82% of the *window* tall, which a stage cannot
 *  contain; inside the gallery's stages it is held at 520 px. */
function DrawerHeightPin() {
  return <style>{".gallery-overlay-stage .drawer { height: 520px; max-height: 520px; }"}</style>;
}

// ── Dialog clients ──────────────────────────────────────────────────

const DIRS_CLIENT = fixtureClient({
  list_dirs: (args: Record<string, unknown>) => {
    const path = String(args.path || "/Users/ada/work");
    return {
      path,
      parent: path.split("/").slice(0, -1).join("/") || "/",
      dirs: ["igni", "igni-app", "igni-core", "igni-sdk", "notes", "playground"],
      home: "/Users/ada",
      error: "",
    };
  },
});
const LOGIN_CLIENT = fixtureClient({ login: { started: true } });
const PREVIEW_CLIENT = fixtureClient({
  read_file: { path: "src/server.py", contents: SERVER_PY, size: SERVER_PY.length, language: "python" },
});

const TRUST_ASK = {
  state: "ask" as const,
  can_trust: true,
  reason: "",
  path: "/Users/ada/work/igni-app",
  remote: "github.com/ignite-ember/igni-app",
  policy_mode: "ask",
  gated: "hooks, MCP servers and project skills",
};
const TRUST_BLOCKED = {
  ...TRUST_ASK,
  path: "/Users/ada/Downloads/unknown-repo",
  remote: null,
  can_trust: false,
  reason: "Your organisation only allows folders cloned from github.com/acme.",
  policy_mode: "allowlist",
};

export function OverlaysSection() {
  return (
    <GallerySection
      id="overlays"
      title="Overlays"
      lede="What opens over the window: toasts, the notifications sheet, dialogs, the sign-in wall, the file viewer, the side dock and the file preview — each held inside its own stage here instead of covering the page."
    >
      <GalleryGroup title="Toasts">
        <GalleryItem
          name="Toasts — one per category"
          path="components/Toasts.tsx · toasts/ToastCard.tsx · NotificationCard.tsx"
          note="Approval, failed, finished, background, update, extension (two), mentions and a notice. A toast leaves after 8 s; the stack then comes back."
          wide
        >
          <ToastStack toasts={ALL_TOASTS} />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Notifications sheet">
        <GalleryItem
          name="NotificationsPanel"
          path="components/NotificationsPanel.tsx · NotificationList.tsx · NotificationCard.tsx · CategoryChips.tsx"
          wide
        >
          <OverlayStage height={640}>
            <NotificationsPanel client={FLOOR} sourceName={(id) => id} actions={ACTIONS} onClose={NOOP} />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="NotificationsPanel — empty" path="components/NotificationsPanel.tsx" wide>
          <OverlayStage height={640}>
            <NotificationsPanel client={EMPTY_FLOOR} sourceName={(id) => id} actions={ACTIONS} onClose={NOOP} />
          </OverlayStage>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Dialogs">
        <GalleryItem name="LoginDialog · LoginPanel" path="components/LoginDialog.tsx · panels/LoginPanel.tsx" oldLook>
          <OverlayStage height={260}>
            <LoginDialog client={LOGIN_CLIENT} onClose={NOOP} onSignedIn={NOOP} onFailed={NOOP} />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="DirectoryPicker" path="components/panels/DirectoryPicker.tsx" oldLook>
          <OverlayStage height={560}>
            <DirectoryPicker
              client={DIRS_CLIENT}
              title="Lock session to a project folder"
              initialPath="/Users/ada/work"
              onSelect={NOOP}
              onCancel={NOOP}
            />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="UpdatePrompt" path="components/UpdatePrompt.tsx">
          <OverlayStage height={300}>
            <UpdatePrompt info={UPDATE?.toWire() ?? { available: true, current_version: "0.9.1", latest_version: "0.9.2" }} onDismiss={NOOP} />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="HostDialog — an extension asks" path="components/HostDialog.tsx">
          <OverlayStage height={360}>
            <HostDialog
              dialog={{
                id: "gallery-host",
                source: "acme.reviewer",
                spec: {
                  kind: "extension",
                  title: "Name the review",
                  body: "The reviewer files its findings under this name.",
                  input: { label: "Name", placeholder: "feat/account-menu", value: "feat/account-menu" },
                  buttons: [
                    { id: "cancel", label: "Cancel" },
                    { id: "ok", label: "Start review", primary: true },
                  ],
                },
              }}
              sourceName="Reviewer"
              onAnswer={NOOP}
            />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="WorkspaceTrustDialog — ask" path="components/WorkspaceTrustDialog.tsx">
          <OverlayStage height={380}>
            <WorkspaceTrustDialog client={fixtureClient()} status={TRUST_ASK} onClose={NOOP} />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="WorkspaceTrustDialog — policy refuses" path="components/WorkspaceTrustDialog.tsx">
          <OverlayStage height={380}>
            <WorkspaceTrustDialog client={fixtureClient()} status={TRUST_BLOCKED} onClose={NOOP} />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem
          name="Drawer as a modal (InfoPanel)"
          path="components/panels/Drawer.tsx · panels/InfoPanel.tsx"
          note="A panel outside a page frame draws as this modal drawer, 82% of the window tall (fixed at 520 px here). InfoPanel itself is mounted nowhere today."
          wide
        >
          <OverlayStage height={600}>
            <DrawerHeightPin />
            <InfoPanel
              title="Agents"
              markdown={"## Agents\n\n- **reviewer** — reviews a diff for correctness\n- **security** — looks for secrets and unsafe calls\n\n_Run one with `/agents run <name>`._"}
              onClose={NOOP}
            />
          </OverlayStage>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Signed out">
        <GalleryItem name="SignInWall" path="components/SignInWall.tsx" oldLook note="The window while nobody is signed in, at its first step." wide>
          <OverlayStage height={560}>
            <SignInWall client={fixtureClient()} onSignIn={NOOP} />
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="SignedOutApp — the wall with the login dialog over it" path="components/SignedOutApp.tsx" oldLook wide>
          <OverlayStage height={560}>
            <SignedOutApp
              client={LOGIN_CLIENT}
              panel={{ kind: "login" }}
              onSignIn={NOOP}
              onClosePanel={NOOP}
              onSignedIn={NOOP}
              onFailed={NOOP}
            />
          </OverlayStage>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="File viewer">
        <GalleryItem name="FileViewer — code" path="components/pages/files/FileViewer.tsx · highlight.ts">
          <Viewer path="src/server.py" />
        </GalleryItem>
        <GalleryItem name="FileViewer — markdown" path="components/pages/files/FileViewer.tsx · markdown/FileMarkdown.tsx">
          <Viewer path="README.md" />
        </GalleryItem>
        <GalleryItem name="FileViewer — image" path="components/pages/files/FileViewer.tsx · ImageZoomView.tsx">
          <Viewer
            path="docs/shot-harbour.png"
            bytes={{ path: "docs/shot-harbour.png", data: PICTURES["shot-harbour.png"], mediaType: "image/svg+xml", size: 51_002 }}
          />
        </GalleryItem>
        <GalleryItem
          name="FileViewer — PDF"
          path="components/pages/files/FileViewer.tsx · PdfFrame.tsx"
          note="The browser's own PDF viewer draws it; a headless browser leaves the frame empty."
        >
          <Viewer path="docs/Q3-report.pdf" bytes={{ path: "docs/Q3-report.pdf", data: PDF, mediaType: "application/pdf", size: 612 }} />
        </GalleryItem>
        <GalleryItem name="FileViewer — nothing open" path="components/pages/files/FileViewer.tsx">
          <Viewer path="" />
        </GalleryItem>
        <GalleryItem name="FileViewer — a binary file" path="components/pages/files/FileViewer.tsx">
          <Viewer path="dist/igni.wasm" />
        </GalleryItem>
        <GalleryItem name="ImageZoomView" path="components/pages/files/ImageZoomView.tsx">
          <div style={{ height: 320, display: "flex", border: "1px solid var(--border)", borderRadius: "var(--radius)", overflow: "hidden" }}>
            <ImageZoomView src={sampleUrl} alt="Sample picture" />
          </div>
        </GalleryItem>
        <GalleryItem name="FileNavigator" path="components/pages/files/FileNavigator.tsx">
          <NavigatorSample />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Side dock">
        <GalleryItem name="SideDock — Files" path="components/SideDock.tsx · FilesDock.tsx" oldLook note="The old look is the dock's buttons." wide>
          <DockSample terminal={false} />
        </GalleryItem>
        <GalleryItem
          name="SideDock — Files and Terminal"
          path="components/SideDock.tsx · terminal/TerminalPane.tsx"
          oldLook
          note="The terminal is a real xterm; its shell is a canned one."
          wide
        >
          <DockSample terminal />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="File preview">
        <GalleryItem name="FilePreview" path="components/FilePreview.tsx" oldLook note="The plain-browser fallback for opening a file; a drawer 82% of the window tall (fixed at 520 px here)." wide>
          <OverlayStage height={600}>
            <DrawerHeightPin />
            <FilePreview client={PREVIEW_CLIENT} path="src/server.py" onClose={NOOP} />
          </OverlayStage>
        </GalleryItem>
      </GalleryGroup>
    </GallerySection>
  );
}
