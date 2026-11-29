/**
 * The redesign sandbox: the chat components this branch redraws, in
 * every state each of them can be in.
 *
 * Reachable at ``?demo=redesign`` (see main.tsx). It is the spec for
 * the new look — the owner reads the screenshots of this page — so
 * keep the scenarios self-contained and every state on screen.
 */

import { useState } from "react";

import { ChatItemView } from "../components/chatItems/ChatItemView";
import { HitlDialog } from "../components/HitlDialog";
import { CodeBlock } from "../components/markdown/CodeBlock";
import { ChatItemFactory } from "../chat/chatItemFactory";
import { ChatItemIds } from "../chat/chatItemIds";
import type { PlanTask } from "../chat/planTasks";
import type { HITLRequest } from "../protocol/messages";

const chatItems = new ChatItemFactory(new ChatItemIds());

const SHORT_CODE = `npm run build -- --target web`;
const LONG_CODE = `const watcher = createWatcher({
  root: projectDir,
  include: ["**/*.ts", "**/*.tsx"],
  exclude: ["node_modules", "dist", ".git"],
  onChange: async (event) => {
    const batch = await collectBatch(event.paths);
    await bus.publish(batch);
  },
});

watcher.start();
watcher.on("error", (err) => {
  log.warn("watcher failed", { err });
});`;

const PLAN_MARKDOWN = `## Ship the release checklist

The release has five steps and two of them need a human.

1. Cut the tag and let CI build the bundle.
2. Publish to the registry.
3. **Verify** the digest against the signature.
4. Announce in the channel.
5. Archive the run record.`;

const PLAN_TASKS: PlanTask[] = [
  { content: "Cut the release tag", status: "pending", activeForm: "Cutting the release tag" },
  { content: "Publish the bundle", status: "pending", activeForm: "Publishing the bundle" },
  { content: "Verify the digest", status: "pending", activeForm: "Verifying the digest" },
  { content: "Announce the release", status: "pending", activeForm: "Announcing the release" },
];

const IN_FLIGHT_TASKS: PlanTask[] = [
  { ...PLAN_TASKS[0], status: "completed" },
  { ...PLAN_TASKS[1], status: "in_progress" },
  PLAN_TASKS[2],
  PLAN_TASKS[3],
];

const DONE_TASKS: PlanTask[] = PLAN_TASKS.map((t) => ({ ...t, status: "completed" as const }));

const SHELL_OK = {
  ...chatItems.shell("npm run build -- --target web"),
  output: "built in 4.2s\ndist/index.html  0.42 kB\n",
  exitCode: 0,
};

const SHELL_FAILED = {
  ...chatItems.shell("pytest tests/ -q"),
  output: "FAILED tests/test_release.py::test_digest - AssertionError: digests differ\n1 failed, 12 passed in 8.31s\n",
  exitCode: 1,
};

const SHELL_RUNNING = {
  ...chatItems.shell("npm run watch"),
  output: "",
  exitCode: null,
};

const LOOP_ITEM = chatItems.loop(
  `<loop-iteration index="2" total="3">\nKeep going until the suite is green.\n</loop-iteration>`,
);

const COMPACT_ITEM = chatItems.compact(
  "Compacted 41 messages",
  "The release work is done; the suite is green and the digest verifies. What is left is announcing it and archiving the run record.",
);

const ERROR_ITEM = chatItems.error(
  "The digest of igni-bundle:0.7.0 does not match the signature on the release tag.",
);

const SHELL_REQUEST: HITLRequest = {
  type: "hitl_request",
  requirement_id: "req-1",
  tool_name: "run_shell_command",
  friendly_name: "Run shell command",
  tool_args: { command: "rm -rf /tmp/scratch && npm run release -- --publish" },
  details: "The agent wants to remove the scratch directory and publish the bundle.",
  agent_path: [],
};

export function RedesignDemo() {
  const [planState, setPlanState] = useState<"pending" | "approved" | "dismissed">("pending");
  const [answered, setAnswered] = useState<string | null>(null);

  const livePlan = chatItems.plan({
    plan: PLAN_MARKDOWN,
    tasks: PLAN_TASKS,
    state: planState,
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "var(--bg)",
      }}
    >
      <header className="brand-band" style={{ flexShrink: 0 }}>
        <div className="brand-band-inner">
          <h1 className="brand-name">igni · redesign demo</h1>
        </div>
      </header>

      <main
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "12px 18px 60px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        {/* ── 1. The code block ── */}
        <section className="demo-section">
          <h2 className="demo-section-title">1. Code block — copy and expand</h2>
          <p className="demo-section-blurb">
            Two quiet icon buttons in the block's top-right corner: copy
            (which shows a tick for a moment) and expand, for a block too
            tall to read at a glance. They appear when the pointer is
            over the block or when the keyboard is inside it.
          </p>
          <div className="msg-assistant">
            <CodeBlock>{SHORT_CODE}</CodeBlock>
            <CodeBlock>{LONG_CODE}</CodeBlock>
          </div>
        </section>

        {/* ── 2. The plan card ── */}
        <section className="demo-section">
          <h2 className="demo-section-title">2. Plan card — pending</h2>
          <p className="demo-section-blurb">
            One card: the plan's title and its state in the header row,
            the plan's own text, the checklist it ticks off, and the two
            decisions while it waits. The state is a chip, not a slab of
            colour. Click Approve or Refine to see the states below.
          </p>
          <ChatItemView
            item={livePlan}
            handlers={{
              plan: {
                approve: () => setPlanState("approved"),
                reject: () => setPlanState("dismissed"),
              },
            }}
          />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">3. Plan card — approved</h2>
          <p className="demo-section-blurb">
            Decided: the buttons go, the chip says what was decided, the
            plan stays — it is part of the conversation.
          </p>
          <ChatItemView
            item={chatItems.plan({ plan: PLAN_MARKDOWN, tasks: PLAN_TASKS, state: "approved" })}
          />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">4. Plan card — dismissed</h2>
          <p className="demo-section-blurb">
            Refined away: the same card, quietly grey, saying what
            happened.
          </p>
          <ChatItemView
            item={chatItems.plan({ plan: PLAN_MARKDOWN, tasks: PLAN_TASKS, state: "dismissed" })}
          />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">5. Plan card — checklist in flight</h2>
          <p className="demo-section-blurb">
            After Approve, the agent works the plan: each step carries
            its own mark — a tick, a dot, an empty ring.
          </p>
          <ChatItemView
            item={chatItems.plan({ plan: PLAN_MARKDOWN, tasks: IN_FLIGHT_TASKS, state: "approved" })}
          />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">6. Plan card — checklist done</h2>
          <p className="demo-section-blurb">
            Every step ticked: the proof that the approved plan was
            executed.
          </p>
          <ChatItemView
            item={chatItems.plan({ plan: PLAN_MARKDOWN, tasks: DONE_TASKS, state: "approved" })}
          />
        </section>

        {/* ── 3. The transcript cards ── */}
        <section className="demo-section">
          <h2 className="demo-section-title">7. Compact card</h2>
          <p className="demo-section-blurb">
            A compaction: what happened in the header row, the summary
            behind the chevron.
          </p>
          <ChatItemView item={COMPACT_ITEM} />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">8. Loop iteration</h2>
          <p className="demo-section-blurb">
            One ``/loop`` pass: the prompt it carries, and the full
            wrapped prompt behind "show prompt".
          </p>
          <ChatItemView item={LOOP_ITEM} />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">9. Shell — running</h2>
          <p className="demo-section-blurb">
            A command in flight: the command in the header row, its
            state in the chip.
          </p>
          <ChatItemView item={SHELL_RUNNING} />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">10. Shell — exit 0</h2>
          <p className="demo-section-blurb">
            Done and well: the chip says so, in the quiet hue. The
            command and its output are one click away.
          </p>
          <ChatItemView item={SHELL_OK} />
        </section>

        <section className="demo-section">
          <h2 className="demo-section-title">11. Shell — exit 1</h2>
          <p className="demo-section-blurb">
            A failure is a chip in the failure hue — not a red wall.
            The output says what went wrong.
          </p>
          <ChatItemView item={SHELL_FAILED} />
        </section>

        {/* ── 4. The error line ── */}
        <section className="demo-section">
          <h2 className="demo-section-title">12. Error line</h2>
          <p className="demo-section-blurb">
            A soft failure: the mark that says it went wrong, in the
            notification's failure hue, and the words that say what.
          </p>
          <ChatItemView item={ERROR_ITEM} />
        </section>

        {/* ── 5. The approval's command ── */}
        <section className="demo-section">
          <h2 className="demo-section-title">13. Approval — the command</h2>
          <p className="demo-section-blurb">
            The command the agent wants to run: the folder it runs in,
            quietly, above one monospace line. The preview belongs to
            the dialog — the list, the buttons and the mode switch are
            unchanged.
          </p>
          <HitlDialog
            requirements={[SHELL_REQUEST]}
            onResolve={() => setAnswered("answered")}
            projectDir="/Users/dmytrozezyk/ai_coding/igni-app"
          />
          <p className="demo-section-blurb">{answered ? "answered" : "waiting for you"}</p>
        </section>
      </main>
    </div>
  );
}
