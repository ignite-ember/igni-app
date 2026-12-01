/** Sample agents for the Agents demo (``?demo=agents``).
 *
 *  Enough to see the page as it is: a panel per source, a project wide
 *  enough for its row of cards to scroll sideways, a plugin's agents
 *  under the plugin, and two agents made this session, which carry the
 *  keep and discard actions. */

import type { AgentRow } from "../../components/panels/agents/agentRecord";

const PROJECT = "/work/acme-web/.igni/agents";
const LOCAL = "/work/acme-web/.igni/agents.local";
const HOME = "/Users/dev/.igni/agents";
const BUNDLED = "/opt/igni/igni_core/bundled_agents";
const PLUGIN = "/Users/dev/.igni/plugins/acme/agents";

export const AGENTS: AgentRow[] = [
  {
    name: "schema-migrator",
    description: "Plans and writes the migration for a changed schema.",
    model: "sonnet",
    is_ephemeral: true,
    tools: ["Read", "Grep", "Edit", "Bash"],
    tags: ["database"],
  },
  {
    name: "perf-auditor",
    description: "Reads a hot path and says where the time goes.",
    model: "opus",
    is_ephemeral: true,
    tools: ["Read", "Grep"],
    tags: ["performance"],
  },
  {
    name: "reviewer",
    description: "Reviews a change for bugs and says what to do about them.",
    model: "opus",
    can_orchestrate: true,
    tools: ["Read", "Grep", "Glob"],
    unknown_tools: ["Ghost"],
    tags: ["review", "quality"],
    mcp_servers: ["github"],
    source_path: `${PROJECT}/reviewer.md`,
  },
  {
    name: "architect",
    description: "Shapes a feature before it is written, and writes the plan.",
    model: "opus",
    can_orchestrate: true,
    tools: ["Read", "Grep", "Write"],
    tags: ["design"],
    source_path: `${PROJECT}/architect.md`,
  },
  {
    name: "tester",
    description: "Writes the tests a change is missing, and runs them.",
    tools: ["Read", "Edit", "Bash"],
    tags: ["testing", "quality"],
    source_path: `${PROJECT}/tester.md`,
  },
  {
    name: "docs-writer",
    description: "Keeps the docs true to the code they describe.",
    tools: ["Read", "Edit", "Write"],
    tags: ["docs"],
    source_path: `${PROJECT}/docs-writer.md`,
  },
  {
    name: "refactorer",
    description: "Moves code without changing what it does.",
    model: "sonnet",
    tools: ["Read", "Edit", "Bash"],
    tags: ["cleanup"],
    source_path: `${PROJECT}/refactorer.md`,
  },
  {
    name: "security-auditor",
    description: "Hunts for the ways a request could be abused.",
    model: "opus",
    tools: ["Read", "Grep"],
    tags: ["security", "review"],
    source_path: `${PROJECT}/security-auditor.md`,
  },
  {
    name: "release-manager",
    description: "Prepares a release, writes the notes and checks the gates.",
    tools: ["Read", "Bash", "Write"],
    tags: ["release"],
    source_path: `${PROJECT}/release-manager.md`,
  },
  {
    name: "onboarding-guide",
    description: "Shows a newcomer round the repository, one file at a time.",
    tools: ["Read", "Glob"],
    tags: ["docs", "learning"],
    source_path: `${PROJECT}/onboarding-guide.md`,
  },
  {
    name: "acme:linter",
    description: "Runs the house style rules over the changed files.",
    tools: ["Read", "Bash"],
    tags: ["style"],
    source_path: `${PLUGIN}/linter.md`,
  },
  {
    name: "acme:formatter",
    description: "Formats what the linter would complain about.",
    tools: ["Read", "Edit", "Bash"],
    tags: ["style"],
    source_path: `${PLUGIN}/formatter.md`,
  },
  {
    name: "scratchpad",
    description: "My own notes, kept out of the repository.",
    is_ephemeral: false,
    source_path: `${LOCAL}/scratchpad.md`,
  },
  {
    name: "nightly-triage",
    description: "Reads the overnight failures and says which matter.",
    tools: ["Read", "Grep"],
    tags: ["ops"],
    source_path: `${HOME}/nightly-triage.md`,
  },
  {
    name: "explore",
    description: "Searches a codebase and reports what it found.",
    tools: ["Read", "Grep", "Glob"],
    source_path: `${BUNDLED}/explore.md`,
  },
  {
    name: "plan",
    description: "Plans an implementation and hands it over.",
    tools: ["Read", "Grep", "Write"],
    source_path: `${BUNDLED}/plan.md`,
  },
];

/** The pool with nothing in it: the page's empty state. */
export const NO_AGENTS: AgentRow[] = [];
