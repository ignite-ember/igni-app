/**
 * A real igni server, and the igni backend that signs in to it.
 *
 * The app's browser suite has never talked to a deployed igni server.
 * `fixtures/live-be.ts` spawns igni-core, which is the backend — the
 * app's peer — and every spec that needs a model points it at
 * `scripts/e2e/scripted_model.py`, a model that lives in the same
 * process tree as the test. igni-server's own suite covers the server
 * alone. Nothing joins them, so the path a person actually walks — the
 * app, over the network, signing in to their organisation's server and
 * talking to a model it routes — has never run.
 *
 * This fixture is that join. It starts the *server* by the server
 * repository's own means (`tools/app-e2e-stack.sh`, which brings up
 * Postgres, Redis, the stub model, the API and the portal), seeds the
 * account the app signs in with, and then starts an igni backend
 * pointed at that server: its model registry entry routes through the
 * server's chat proxy with the server's token, which is the sentinel
 * `api_key: cloud_token` and resolves at call time from the
 * credentials file the app's own sign-in writes.
 *
 * No model key anywhere: the server's model is the journey's stub,
 * wired in as the deployment's inference backend.
 *
 * The backend half is deliberately *not* `fixtures/live-be.ts`, and the
 * difference is the point: a live backend signs the app in with a
 * throwaway credentials file, so the app is already signed in and the
 * sign-in path is never exercised. This one starts with no credentials
 * at all — the app opens on the sign-in wall, exactly as a person who
 * has never used this server would — and the server it talks to is
 * written into the user's own configuration, which only the user tier
 * may set.
 *
 * The server repository is found beside this one (`../igni-server`),
 * or wherever `IGNI_SERVER_DIR` points. Without it there is nothing to
 * test against, and the specs skip — declared, with a tag, so the
 * suite cannot go quiet about it (see `reporters/skips.ts`).
 *
 * `IGNI_LIVE_SERVER=1` reuses a stack the developer already has up
 * (`tools/app-e2e-stack.sh up` and `... seed`), which is the fast
 * loop: no Postgres to start, no migrations to run.
 */

import { test as base, type BrowserContext } from "@playwright/test";
import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

// Project root: walk up from clients/web/e2e/fixtures to the repo root.
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "..", "..", "..", "..");

/** igni-server's checkout: the server this app talks to. */
export const SERVER_REPO =
  process.env.IGNI_SERVER_DIR ?? path.resolve(REPO_ROOT, "..", "igni-server");

/** igni-core's checkout: the backend the app drives. */
export const IGNI_CORE =
  process.env.IGNI_CORE_DIR ?? path.resolve(REPO_ROOT, "..", "igni-core");

/** The backend's interpreter. The app's other live specs need it too. */
export const VENV_PYTHON = path.join(IGNI_CORE, ".venv", "bin", "python");

/** The stack script, in the server repository. */
const STACK_SCRIPT = path.join(SERVER_REPO, "tools", "app-e2e-stack.sh");

/** Where the stack script keeps its state: the seed, the logs, the pids. */
const RUN_DIR = path.join(SERVER_REPO, "tools", "app_e2e", "run");

/** The account the app signs in with, as the seeder made it. */
export type Seed = {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  org_id: string;
  org_slug: string;
  org_display_name: string;
  access_token: string;
};

/** Where the stack is, and who is in it. */
export type LiveServer = {
  /** The server's API root — the address the app signs in to. */
  apiUrl: string;
  /** The server's portal — the page the browser signs in on. */
  portalUrl: string;
  /** The model the server serves, and the stub behind it. */
  model: string;
  /** The account the app signs in with. */
  seed: Seed;
  /** Every request the server forwarded to the model, as JSON lines. */
  forwarded(): string[];
  /** Stop the server, and everything it started. */
  stop(): Promise<void>;
};

/** The igni backend, wired to the server above. */
export type LiveBackend = {
  /** `ws://127.0.0.1:PORT` — what the app takes as `?ws=`. */
  wsUrl: string;
  /** The backend's per-launch window token. */
  token: string;
  /** The backend's own HOME, where the sign-in writes its credentials. */
  home: string;
  /** Stop the backend and remove everything it wrote. */
  stop(): Promise<void>;
};

/** What a child process left behind: its output, and how it ended. */
type RunResult = { stdout: string; stderr: string };

/** Run a command to completion, and keep what it said. */
function run(
  file: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<RunResult> {
  return new Promise<RunResult>((resolve) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: "pipe",
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk.toString()));
    child.stderr.on("data", (chunk) => (err += chunk.toString()));
    child.on("error", (error) => {
      err += String(error);
    });
    child.on("close", (code) => {
      resolve({
        stdout: out,
        stderr: code === 0 ? err : `${err}\n${file} exited with ${code}`,
      });
    });
  });
}

/** Why this run cannot have a server, or null if it can. */
export function whyNoServer(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (env.IGNI_LIVE_SERVER) return null;
  if (!fs.existsSync(STACK_SCRIPT)) {
    return (
      `no igni server checkout at ${SERVER_REPO}: ${STACK_SCRIPT} does not exist. ` +
      `Clone ignite-ember/igni-server beside this repository, or point ` +
      `IGNI_SERVER_DIR at a checkout.`
    );
  }
  if (!fs.existsSync(VENV_PYTHON)) {
    return (
      `no igni backend at ${VENV_PYTHON}. Create the venv (\`uv sync\` in an ` +
      `igni-core checkout, IGNI_CORE_DIR or ../igni-core).`
    );
  }
  return null;
}

/**
 * Remove a directory, and keep trying.
 *
 * The backend is killed first, but a file it had open can still be
 * there when the tree is removed, and macOS answers that with ENOTEMPTY
 * — a cleanup that fails leaves the temp tree behind, and the disk
 * fills up over a campaign (the suite has run hundreds of times).
 */
async function removeTree(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  console.error(`could not remove ${dir}`);
}

/** The igni server, brought up by the server repository's own script. */
class ServerStack {
  private readonly repo: string;

  constructor(repo: string) {
    this.repo = repo;
  }

  /** Start the stack, and seed the account the app signs in with. */
  async up(): Promise<void> {
    await this.script("up");
    await this.script("seed");
  }

  /** Where the stack is, and who is in it. */
  async read(): Promise<LiveServer> {
    const stack = JSON.parse(
      await fsp.readFile(path.join(RUN_DIR, "stack.json"), "utf8"),
    ) as { api_url: string; portal_url: string; model: string };
    const seed = JSON.parse(
      await fsp.readFile(path.join(RUN_DIR, "seed.json"), "utf8"),
    ) as Seed;
    return {
      apiUrl: stack.api_url,
      portalUrl: stack.portal_url,
      model: stack.model,
      seed,
      forwarded: () => this.forwarded(),
      stop: () => this.down(),
    };
  }

  /** Every request the server forwarded to the model. */
  private forwarded(): string[] {
    try {
      return fs
        .readFileSync(path.join(RUN_DIR, "logs", "stub.jsonl"), "utf8")
        .split("\n")
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  /** Stop everything the stack started. */
  async down(): Promise<void> {
    await this.script("down");
  }

  private async script(command: string): Promise<void> {
    const { stderr } = await run("bash", [STACK_SCRIPT, command], {
      cwd: this.repo,
    });
    if (stderr.trim()) console.error(stderr.trim());
  }
}

/** The igni backend, pointed at the server above. */
class IgniBackend {
  private readonly server: LiveServer;
  private process: ChildProcessWithoutNullStreams | null = null;
  private projectDir = "";
  private home = "";
  private wsUrl = "";
  private token = "";

  constructor(server: LiveServer) {
    this.server = server;
  }

  /** The address the app connects to, and the token it offers. */
  get address(): { wsUrl: string; token: string } {
    return { wsUrl: this.wsUrl, token: this.token };
  }

  /** Where the sign-in writes the credentials the server's token is read from. */
  get homeDir(): string {
    return this.home;
  }

  /** Start the backend, and wait for it to say it is ready. */
  async start(): Promise<void> {
    this.projectDir = await fsp.mkdtemp(path.join(os.tmpdir(), "igni-live-server-"));
    this.home = await fsp.mkdtemp(path.join(os.tmpdir(), "igni-live-server-home-"));
    await this.writeProjectFiles();
    await this.trustProject();
    await this.writeUserConfig();
    await this.writeProjectConfig();
    await this.spawnBackend();
  }

  /**
   * A project for the backend to open, and a git repository inside it.
   *
   * The backend's file index is built from ``git ls-files``, and
   * without a repository it walks *up* looking for one — on a CI
   * runner it can find an enclosing checkout and index that instead.
   * One file is enough; the point is the repository, not the content.
   */
  private async writeProjectFiles(): Promise<void> {
    await fsp.writeFile(
      path.join(this.projectDir, "README.md"),
      "# the project the live-server suite opens\n",
      "utf8",
    );
    try {
      await run("git", ["init", "--quiet"], { cwd: this.projectDir });
    } catch {
      // no git on PATH; the index falls back to a directory walk
    }
  }

  /** Stop the backend, and take the tree it wrote with it. */
  async stop(): Promise<void> {
    await this.killBackend();
    await removeTree(this.projectDir);
    await removeTree(this.home);
  }

  /**
   * Trust the project, through igni's own trust service.
   *
   * Since workspace trust a folder opened for the first time runs
   * untrusted, and the web client shows "Trust this folder?" — a modal
   * whose backdrop covers the composer. The decision is written per
   * user, in the backend's own HOME, and never in the project.
   */
  private async trustProject(): Promise<void> {
    await run(
      VENV_PYTHON,
      [
        "-c",
        "import sys; from igni_core.core.workspace_trust.service import WorkspaceTrust; " +
          "WorkspaceTrust().trust(sys.argv[1])",
        this.projectDir,
      ],
      { cwd: REPO_ROOT, env: { ...process.env, ...this.homeEnv() } },
    );
  }

  /**
   * The user's own configuration: which server this install talks to.
   *
   * `api_url` may only be set by the user tier, not by a project's
   * config — so it goes in `~/.igni/config.yaml`, and the app's own
   * `set_server` writes to the same file when the person confirms the
   * address on the sign-in wall.
   *
   * The update check is off: it reaches PyPI, which a test has no
   * business doing, and the prompt it raises covers the composer.
   */
  private async writeUserConfig(): Promise<void> {
    const dir = path.join(this.home, ".igni");
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, "config.yaml"),
      [
        `api_url: ${this.server.apiUrl}`,
        `portal_url: ${this.server.portalUrl}`,
        "update_check_ttl: 0",
        "",
      ].join("\n"),
      "utf8",
    );
  }

  /**
   * The project's configuration: the model, routed through the server.
   *
   * `api_key: cloud_token` is a sentinel, not a token: the entry asks
   * for the sign-in's token, read from the credentials file at call
   * time. The bearer is only sent because the entry's URL is the same
   * origin as the configured server — the rule that keeps one
   * deployment's token from travelling to another host.
   */
  private async writeProjectConfig(): Promise<void> {
    const dir = path.join(this.projectDir, ".igni");
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(
      path.join(dir, "config.local.yaml"),
      [
        "models:",
        "  default: e2e-server",
        "  registry:",
        "    e2e-server:",
        "      provider: openai_like",
        `      model_id: ${this.server.model}`,
        `      url: ${this.server.apiUrl}/v1`,
        "      api_key: cloud_token",
        "      context_window: 8192",
        "      vision: false",
        "",
      ].join("\n"),
      "utf8",
    );
  }

  /** Start the backend, and read the address it bound. */
  private async spawnBackend(): Promise<void> {
    this.token = randomBytes(32).toString("base64url");
    const child = spawn(
      VENV_PYTHON,
      ["-m", "igni_core.backend", "--ws-port", "0", "--project-dir", this.projectDir],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          ...this.homeEnv(),
          // The backend stops when this process goes, so a crashed run
          // leaves no backend behind.
          IGNI_PARENT_PID: String(process.pid),
          IGNI_WS_TOKEN: this.token,
          // The backend keeps its own log; this puts it beside the
          // stdout this fixture collects, so a failure in the sign-in
          // is legible.
          IGNI_DEBUG_LOG_PATH: this.logPath,
        },
      },
    ) as ChildProcessWithoutNullStreams;
    this.process = child;
    this.wsUrl = await this.waitForReady(child);
  }

  /** Where the backend's own output is kept. */
  get logPath(): string {
    return path.join(this.home, "backend.log");
  }

  /** Keep the backend's own words, in the tree this fixture removes. */
  private record(text: string): void {
    try {
      fs.appendFileSync(this.logPath, text);
    } catch {
      /* the log is a convenience, never a requirement */
    }
  }

  /** The ready line the backend prints: its own JSON envelope. */
  private waitForReady(child: ChildProcessWithoutNullStreams): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let buffer = "";
      let stderr = "";
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `the backend did not report ready within 60s.\nstderr:\n${stderr.slice(-2000)}`,
            ),
          ),
        60_000,
      );
      child.stderr.on("data", (chunk) => {
        const text = chunk.toString();
        stderr += text;
        this.record(text);
      });
      child.stdout.on("data", (chunk) => {
        const text = chunk.toString();
        buffer += text;
        this.record(text);
        for (const line of buffer.split("\n")) {
          const text = line.trim();
          if (!text.startsWith("{")) continue;
          try {
            const parsed = JSON.parse(text) as { status?: string; ws_url?: string };
            if (parsed.status === "ready" && parsed.ws_url) {
              clearTimeout(timer);
              resolve(String(parsed.ws_url));
              return;
            }
          } catch {
            /* a partial line; keep buffering */
          }
        }
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(
          new Error(
            `the backend exited with ${code} before it was ready.\nstderr:\n${stderr.slice(-2000)}`,
          ),
        );
      });
    });
  }

  /** SIGTERM first, then SIGKILL: the backend's shutdown drains a beat. */
  private async killBackend(): Promise<void> {
    const child = this.process;
    if (!child) return;
    this.process = null;
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already dead */
        }
        resolve();
      }, 5_000);
      child.on("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private homeEnv(): NodeJS.ProcessEnv {
    return { HOME: this.home, USERPROFILE: this.home };
  }
}

/** Every page of a context offers the backend's window token. */
async function offerToken(context: BrowserContext, token: string): Promise<void> {
  await context.addInitScript((value) => {
    (
      window as unknown as { __IGNI_WS_TOKEN__?: string }
    ).__IGNI_WS_TOKEN__ = value;
  }, token);
}

export const test = base.extend<
  {
    liveBackend: LiveBackend;
  },
  {
    liveServer: LiveServer;
  }
>({
  // The server is worker-scoped: it costs a Postgres, a migration and
  // a portal to start, and nothing in it is per-test.
  liveServer: [
    async ({}, use) => {
      const why = whyNoServer();
      // CI sets this: there a missing server is a broken job, not a skip.
      if (why && process.env.IGNI_E2E_REQUIRE_SERVER) throw new Error(why);
      if (why) test.skip(true, why);
      const stack = new ServerStack(SERVER_REPO);
      const borrowed = process.env.IGNI_LIVE_SERVER;
      if (!borrowed) await stack.up();
      const server = await stack.read();
      try {
        await use({ ...server, stop: async () => (borrowed ? undefined : stack.down()) });
      } finally {
        if (!borrowed) await stack.down();
      }
    },
    { scope: "worker" },
  ],

  // The backend is test-scoped: each test gets its own home, its own
  // credentials file and its own session, so one test's sign-in is not
  // the next test's signed-in state.
  liveBackend: async ({ liveServer, context }, use) => {
    const backend = new IgniBackend(liveServer);
    await backend.start();
    const { wsUrl, token } = backend.address;
    await offerToken(context, token);
    try {
      await use({ wsUrl, token, home: backend.homeDir, stop: () => backend.stop() });
    } finally {
      await backend.stop();
    }
  },
});

export { expect } from "@playwright/test";
