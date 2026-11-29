/**
 * The scripted team run the demo plays.
 *
 * The beats are what the backend's ``orchestrate_event`` push would
 * carry for a broadcast of four specialists, plus the chat items
 * around them, with the timings they would carry them at. Nothing here
 * is drawn: the player walks the beats and the chat's own reducer
 * folds them, so the demo runs the live path.
 */

import type {
  ChatItem,
  StatsItem,
  ToolItem,
  ToolStatus,
  UserItem,
} from "../../chat/chatItem";
import { ChatItemFactory } from "../../chat/chatItemFactory";
import type { ChatItemIds } from "../../chat/chatItemIds";
import { ChatTranscript } from "../../chat/chatTranscript";
import type { OrchestrateEvent } from "../../protocol/orchestrateEvents";
import type { ScenarioBeat } from "../subagentPlayer";

/** The run the main turn's tool calls belong to. */
const RUN_ID = "demo-run";

/** The scripted team run: the beats, and the way they fold into the
 *  transcript the live chat keeps. */
export class SubagentScenario {
  /** The items the turn starts with: the person's question. */
  readonly seed: ChatItem[];
  /** The beats of the run, in order. */
  readonly beats: ScenarioBeat[];

  private readonly factory: ChatItemFactory;

  constructor(
    private readonly ids: ChatItemIds,
    /** The card the run's events belong to; a run of its own gets a
     *  card of its own, so what it drew is not what the last one did. */
    private readonly cardId: string,
  ) {
    this.factory = new ChatItemFactory(ids);
    this.seed = [this.user("do a full security pass on this repo — secrets, perms, dependency risk. parallel where you can.")];
    this.beats = this.tape();
  }

  /** Fold one beat into the transcript the way the chat's reducer does. */
  fold(items: ChatItem[], beat: ScenarioBeat): ChatItem[] {
    if (beat.kind === "item") return [...items, beat.item];
    if (beat.kind === "tool_done") return this.finishTool(items, beat);
    const transcript = new ChatTranscript(items, this.factory);
    return transcript.applyOrchestrateEvent({ cardId: this.cardId, event: beat.event }).items;
  }

  /** The running tool call finishes: the chat replaces the item it
   *  left running, the way the server reducer does. */
  private finishTool(
    items: ChatItem[],
    beat: Extract<ScenarioBeat, { kind: "tool_done" }>,
  ): ChatItem[] {
    const transcript = new ChatTranscript(items, this.factory);
    const hit = transcript.lastWhere(
      (it): it is ToolItem => it.kind === "tool" && it.status === "running",
    );
    if (!hit) return items;
    return transcript.replaceAt(hit.index, {
      ...hit.item,
      status: beat.isError ? "error" : "done",
      result: beat.result,
      isError: beat.isError,
    }).items;
  }

  private user(text: string): UserItem {
    return { kind: "user", id: this.ids.next(), text, runId: RUN_ID };
  }

  private tool(name: string, args: string, status: ToolStatus = "running", result = ""): ToolItem {
    return {
      kind: "tool",
      id: this.ids.next(),
      runId: RUN_ID,
      name,
      args,
      status,
      result,
      isError: status === "error",
      diffRows: null,
    };
  }

  private stats(): StatsItem {
    return {
      kind: "stats",
      id: this.ids.next(),
      runId: RUN_ID,
      inputTokens: 24100,
      outputTokens: 3120,
      reasoningTokens: 640,
      visibleThinkTokens: 42,
      visibleOutTokens: 486,
      duration: 13.9,
      corrected: true,
    };
  }

  /** The beats of the run: the turn that spawns the team, the team's
   *  own work, the failure, and the merge. */
  private tape(): ScenarioBeat[] {
    const beats: ScenarioBeat[] = [];
    const add = (beat: ScenarioBeat): void => {
      beats.push(beat);
    };
    const say = (atMs: number, text: string, note: string): void => {
      add({ atMs, kind: "item", item: this.factory.assistant(text), note });
    };
    const orchestrate = (atMs: number, event: OrchestrateEvent, note: string): void => {
      add({ atMs, kind: "orchestrate", event, note });
    };

    // The turn: the model decides to fan out.
    say(
      0,
      "I'll fan out four specialists in parallel — secrets, file permissions, dependency risk and a code reviewer — and merge what they find.",
      "the model decides to run a team",
    );
    add({
      atMs: 400,
      kind: "item",
      item: this.factory.thinking(
        "A broad sweep is the right shape here: one reader per concern, so nothing gets skimmed past on the way to the answer.",
      ),
      note: "the model thinks about the shape of the work",
    });
    add({
      atMs: 700,
      kind: "item",
      item: this.tool("spawn_team", "{members: ['secrets', 'perms', 'deps', 'reviewer'], mode: 'broadcast'}"),
      note: "the team is spawned",
    });
    add({
      atMs: 1400,
      kind: "tool_done",
      result: "spawned 4 agents",
      isError: false,
      note: "the team is running",
    });

    // The specialists come up, one after the other.
    orchestrate(
      1600,
      {
        type: "agent_started",
        agent_path: "secrets",
        agent: "secrets",
        parent: null,
        run_id: "run-secrets-1",
        task: "Find any plaintext secrets, API keys or tokens that landed in the repo. Check .env files, config defaults and test fixtures.",
      },
      "the first specialist starts",
    );
    orchestrate(
      1750,
      {
        type: "agent_started",
        agent_path: "perms",
        agent: "perms",
        parent: null,
        run_id: "run-perms-1",
        task: "Audit filesystem permission boundaries — socket modes, credentials.json chmod, any world-readable file holding a secret.",
      },
      "the second specialist starts",
    );
    orchestrate(
      1900,
      {
        type: "agent_started",
        agent_path: "deps",
        agent: "deps",
        parent: null,
        run_id: "run-deps-1",
        task: "Scan the dependencies for known CVEs and unpinned versions. Flag anything coming from a sketchy origin.",
      },
      "the third specialist starts",
    );
    orchestrate(
      2050,
      {
        type: "agent_started",
        agent_path: "reviewer",
        agent: "reviewer",
        parent: null,
        run_id: "run-reviewer-1",
        task: "Scan the source tree for TODOs, FIXMEs and obvious smells, and fix the ones that are safe to fix.",
      },
      "the fourth specialist starts — all four are in flight",
    );

    // Each specialist works: a tool call, then what it found.
    orchestrate(
      2300,
      {
        type: "tool_started",
        agent_path: "secrets",
        tool: "rg",
        tool_call_id: "s-1",
        args: "{pattern: 'sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}', path: '.'}",
      },
      "secrets greps the tree for credential-shaped strings",
    );
    orchestrate(
      3100,
      {
        type: "tool_completed",
        agent_path: "secrets",
        tool: "rg",
        tool_call_id: "s-1",
        result: ".env:4: ANTHROPIC_API_KEY=sk-cp-cglyBn…\ntests/fixtures/sample.env:2: OPENAI_API_KEY=sk-test-fake",
        is_error: false,
      },
      "secrets finds a live key",
    );
    orchestrate(
      3400,
      {
        type: "content_preview",
        agent_path: "secrets",
        text: "Scanning the repo for credential-shaped strings…",
      },
      "secrets says what it is doing",
    );
    orchestrate(
      2600,
      {
        type: "tool_started",
        agent_path: "perms",
        tool: "run_shell_command",
        tool_call_id: "p-1",
        args: "['stat', '-f', '%Sp %N', 'credentials.json', '.env']",
      },
      "perms checks the file modes",
    );
    orchestrate(
      4500,
      {
        type: "tool_completed",
        agent_path: "perms",
        tool: "run_shell_command",
        tool_call_id: "p-1",
        result: "-rw------- credentials.json\n-rw-r--r-- .env",
        is_error: false,
      },
      "perms finds .env world-readable",
    );
    orchestrate(
      4700,
      {
        type: "content_preview",
        agent_path: "perms",
        text: "Checking the file modes on the credential files…",
      },
      "perms says what it is doing",
    );
    orchestrate(
      2900,
      {
        type: "tool_started",
        agent_path: "deps",
        tool: "read_file",
        tool_call_id: "d-1",
        args: "{path: 'pyproject.toml'}",
      },
      "deps reads the dependency set",
    );
    orchestrate(
      5700,
      {
        type: "tool_completed",
        agent_path: "deps",
        tool: "read_file",
        tool_call_id: "d-1",
        result: '[project]\ndependencies = [\n  "agno~=2.4.0",\n  "httpx~=0.28.1",\n  "pydantic~=2.10.0",\n]',
        is_error: false,
      },
      "deps reads the pinned versions",
    );
    orchestrate(
      5900,
      {
        type: "content_preview",
        agent_path: "deps",
        text: "Reading pyproject.toml for the pinned dependency set…",
      },
      "deps says what it is doing",
    );
    orchestrate(
      3200,
      {
        type: "tool_started",
        agent_path: "reviewer",
        tool: "rg",
        tool_call_id: "v-1",
        args: "{pattern: 'TODO|FIXME|XXX', path: 'src/'}",
      },
      "reviewer greps for leftovers",
    );
    orchestrate(
      6900,
      {
        type: "tool_completed",
        agent_path: "reviewer",
        tool: "rg",
        tool_call_id: "v-1",
        result: "src/router.py:42: # TODO: rate-limit this endpoint\nsrc/queue.py:88: # FIXME: race on shutdown",
        is_error: false,
      },
      "reviewer finds the leftovers",
    );
    orchestrate(
      7100,
      {
        type: "content_preview",
        agent_path: "reviewer",
        text: "Grepping the source for leftover TODOs and FIXMEs…",
      },
      "reviewer says what it is doing",
    );

    // The specialists keep going, one of them runs out of road.
    orchestrate(
      3300,
      {
        type: "tool_started",
        agent_path: "secrets",
        tool: "read_file",
        tool_call_id: "s-2",
        args: "{path: '.env'}",
      },
      "secrets opens .env",
    );
    orchestrate(
      8100,
      {
        type: "tool_completed",
        agent_path: "secrets",
        tool: "read_file",
        tool_call_id: "s-2",
        result: "ANTHROPIC_API_KEY=sk-cp-cglyBn…\nDATABASE_URL=postgres://igni:igni@db:5432/igni",
        is_error: false,
      },
      "secrets reads the key",
    );
    orchestrate(
      8300,
      {
        type: "content_preview",
        agent_path: "secrets",
        text: [
          "Scanning the repo for credential-shaped strings…",
          "Found a live key in .env at the repo root.",
        ].join("\n"),
      },
      "secrets reports the key",
    );
    orchestrate(
      8500,
      {
        type: "tool_started",
        agent_path: "deps",
        tool: "read_file",
        tool_call_id: "d-2",
        args: "{path: 'clients/web/package-lock.json'}",
      },
      "deps reads the lockfile",
    );
    orchestrate(
      9300,
      {
        type: "tool_completed",
        agent_path: "deps",
        tool: "read_file",
        tool_call_id: "d-2",
        result: "3 packages are pinned to a git commit, 1 to a tarball URL.",
        is_error: false,
      },
      "deps finds the unpinned origins",
    );
    orchestrate(
      9500,
      {
        type: "agent_completed",
        agent_path: "deps",
        is_error: false,
        input_tokens: 6210,
        output_tokens: 720,
        reasoning_tokens: 180,
      },
      "deps is done",
    );

    // The reviewer fails; the others keep going.
    orchestrate(
      8600,
      {
        type: "tool_started",
        agent_path: "reviewer",
        tool: "edit_file",
        tool_call_id: "v-2",
        args: "{path: 'src/api/router.py', old_string: 'app.add_middleware(RateLimitMiddleware)', new_string: 'app.add_middleware(SmartRateLimit)'}",
      },
      "reviewer tries to fix a leftover",
    );
    orchestrate(
      10500,
      {
        type: "tool_completed",
        agent_path: "reviewer",
        tool: "edit_file",
        tool_call_id: "v-2",
        result: "Error: old_string appears 3 times in src/api/router.py. Provide more surrounding context to make it unique, or use edit_file_replace_all.",
        is_error: true,
      },
      "the reviewer's edit fails",
    );
    orchestrate(
      10700,
      {
        type: "run_error",
        agent_path: "reviewer",
        error: "Tool call failed after 1 attempt",
      },
      "the reviewer errors — the others keep going",
    );
    orchestrate(
      10900,
      {
        type: "agent_completed",
        agent_path: "reviewer",
        is_error: true,
        input_tokens: 4180,
        output_tokens: 260,
        reasoning_tokens: 90,
      },
      "the reviewer is done, in error",
    );
    orchestrate(
      9700,
      {
        type: "tool_started",
        agent_path: "perms",
        tool: "read_file",
        tool_call_id: "p-2",
        args: "{path: 'deploy/values.yaml'}",
      },
      "perms keeps working",
    );
    orchestrate(
      11900,
      {
        type: "tool_completed",
        agent_path: "perms",
        tool: "read_file",
        tool_call_id: "p-2",
        result: "replicas: 2\nserviceAccount: deployer\nautomountServiceAccountToken: true",
        is_error: false,
      },
      "perms finds the token mount",
    );
    orchestrate(
      12100,
      {
        type: "agent_completed",
        agent_path: "perms",
        is_error: false,
        input_tokens: 5340,
        output_tokens: 610,
        reasoning_tokens: 140,
      },
      "perms is done",
    );
    orchestrate(
      12300,
      {
        type: "tool_started",
        agent_path: "secrets",
        tool: "run_shell_command",
        tool_call_id: "s-3",
        args: "['git', 'check-ignore', '-v', '.env']",
      },
      "secrets checks whether .env is ignored",
    );
    orchestrate(
      13100,
      {
        type: "tool_completed",
        agent_path: "secrets",
        tool: "run_shell_command",
        tool_call_id: "s-3",
        result: ".gitignore:12:.env\tignored",
        is_error: false,
      },
      "secrets confirms .env is ignored",
    );
    orchestrate(
      13300,
      {
        type: "content_preview",
        agent_path: "secrets",
        text: [
          "Scanning the repo for credential-shaped strings…",
          "Found a live key in .env at the repo root.",
          "Checking whether .env is gitignored.",
        ].join("\n"),
      },
      "secrets wraps up",
    );
    orchestrate(
      13500,
      {
        type: "agent_completed",
        agent_path: "secrets",
        is_error: false,
        input_tokens: 7120,
        output_tokens: 880,
        reasoning_tokens: 210,
      },
      "the last specialist is done",
    );

    // The merge.
    say(
      13700,
      [
        "Three specialists reported; the reviewer failed on an ambiguous edit. What they found:",
        "",
        "- **Critical**: a live `ANTHROPIC_API_KEY` in `.env` at the repo root. It is gitignored, but it is in the working tree — rotate it.",
        "- **High**: `.env` is `0o644`. `chmod 600` it, or move the key to the system keychain.",
        "- **Medium**: the deploy chart mounts the service-account token automatically. Turn it off unless a workload needs it.",
        "- **Low**: the dependency pins are all `~=`. Supply-chain surface is acceptable.",
        "",
        "The reviewer's leftovers are still there — its edit was ambiguous, so I left the source alone. Want me to redo that one with more context?",
      ].join("\n"),
      "the model merges what the team found",
    );
    add({ atMs: 13900, kind: "item", item: this.stats(), note: "the turn's totals" });

    // The beats are written in the order the story reads, not the order
    // they land: the player walks the tape by time.
    return beats.sort((a, b) => a.atMs - b.atMs);
  }
}
