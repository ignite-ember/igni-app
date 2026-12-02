import { useMemo, useState } from "react";
import { Field, Input, Select, Switch, Text } from "@ignite-ember/ui-react";
import { FilterIcon, SortIcon } from "../Icons";
import type { PanelLevels } from "../PageShell";
import type { IgniClient } from "../../protocol/client";
import type { ExtensionSummary } from "../../extensions/ExtensionPage";
import { OpenOnWeb } from "../../extensions/OpenOnWeb";
import { ControlMenu } from "./ControlMenu";
import { Drawer } from "./Drawer";
import { PanelSearch } from "./PanelSearch";
import { useMasonry } from "./useMasonry";
import { Button, buttonClass } from "../page/Button";
import { DetailSection } from "../page/DetailSection";
import { EntityCard } from "../page/EntityCard";
import { EntityHero } from "../page/EntityHero";
import { PageEmpty } from "../page/PageEmpty";

type ExtSort = "default" | "name-asc" | "name-desc";
type ExtFilter = "all" | "ready" | "failed" | "busy";

const EXT_SORTS: readonly { key: ExtSort; label: string }[] = [
  { key: "default", label: "Default" },
  { key: "name-asc", label: "Name A→Z" },
  { key: "name-desc", label: "Name Z→A" },
];
const EXT_FILTERS: readonly { key: ExtFilter; label: string }[] = [
  { key: "all", label: "All extensions" },
  { key: "ready", label: "Ready" },
  { key: "failed", label: "Failed" },
  { key: "busy", label: "Starting" },
];

/**
 * What is installed, why it is not working, and what it can be set to.
 *
 * `contributes.settings` has been modelled, validated, stored beside
 * the bundle and carried on `list_extensions` for a while — and the
 * only way to change one was to call `set_extension_settings` by
 * hand. A declared setting nobody can reach is a declaration, not a
 * setting.
 *
 * It is also the one place the host says what state an extension is
 * in. Before this, a FAILED extension showed as a sidebar entry that
 * opened onto its own reason; there was nowhere to see the three
 * installed extensions together and notice that one of them had been
 * down since boot.
 */

/** One setting's current value — what the control is bound to. */
type Value = string | number | boolean;

/** The four `Setting.type` values the manifest allows. */
const KNOWN_TYPES = new Set(["string", "number", "boolean", "enum"]);

/**
 * What the form should start at.
 *
 * `values` already has defaults filled in by the backend, so this is
 * a fallback for a setting added by an upgrade that has not been
 * saved since — not the normal path.
 */
function initial(extension: ExtensionSummary): Record<string, Value> {
  const start: Record<string, Value> = {};
  for (const setting of extension.settings) {
    const held = extension.values[setting.key] ?? setting.default;
    if (setting.type === "boolean") start[setting.key] = held === true;
    else if (setting.type === "number") start[setting.key] = Number(held ?? 0);
    else
      start[setting.key] =
        held === undefined || held === null ? "" : String(held);
  }
  return start;
}

function sameValues(
  a: Record<string, Value>,
  b: Record<string, Value>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}

/** The card's state badge, as in v1.0.7: green READY, red FAILED,
 *  amber for anything between (BUSY, starting). */
function stateClass(state: string): string {
  if (state === "ready") return "ext-state ext-state-ready";
  if (state === "failed") return "ext-state ext-state-failed";
  return "ext-state ext-state-busy";
}

/** The hero's status dot: lit when ready, red when failed, dim between. */
function statusDot(state: string): string {
  if (state === "ready") return "is-on";
  if (state === "failed") return "is-failed";
  return "is-off";
}


function SettingsForm({
  extension,
  onSave,
}: {
  extension: ExtensionSummary;
  onSave: (values: Record<string, Value>) => Promise<void>;
}) {
  const saved = useMemo(() => initial(extension), [extension]);
  const [draft, setDraft] = useState<Record<string, Value>>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (key: string, value: Value) =>
    setDraft((current) => ({ ...current, [key]: value }));

  // A number input that has been cleared reads as `NaN`, and sending
  // that would store `null` and look like the setting was reset.
  // Named rather than silently dropped: the administrator typed
  // something, and the form should say which field it cannot use.
  const broken = extension.settings
    .filter((s) => s.type === "number" && Number.isNaN(draft[s.key]))
    .map((s) => s.label);

  const dirty = !sameValues(draft, saved);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await onSave(draft);
    } catch (problem: unknown) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ext-settings">
      {extension.settings.map((setting) => {
        const id = `ext-set-${extension.id}-${setting.key}`;
        // Rendering an unknown type as text would be a guess, and a guess
        // that saves is worse than one that does not.
        if (!KNOWN_TYPES.has(setting.type)) {
          return (
            <Field key={setting.key} label={setting.label}>
              <Text tone="muted">
                needs a newer igni — this one does not know the type “{setting.type}”
              </Text>
            </Field>
          );
        }
        if (setting.type === "boolean") {
          return (
            <Switch
              key={setting.key}
              checked={draft[setting.key] === true}
              onChange={(next) => set(setting.key, next)}
              label={setting.label}
            />
          );
        }
        if (setting.type === "enum") {
          return (
            <Field key={setting.key} label={setting.label} htmlFor={id}>
              <Select
                id={id}
                value={String(draft[setting.key] ?? "")}
                onChange={(e) => set(setting.key, e.target.value)}
              >
                {setting.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </Field>
          );
        }
        if (setting.type === "number") {
          // A cleared number input reads as `NaN`; sending it would store
          // `null` and look like a reset, so name the field and refuse.
          const bad = Number.isNaN(draft[setting.key]);
          return (
            <Field
              key={setting.key}
              label={setting.label}
              htmlFor={id}
              error={bad ? `${setting.label} needs a number` : undefined}
            >
              <Input
                id={id}
                type="number"
                value={bad ? "" : String(draft[setting.key])}
                onChange={(e) => set(setting.key, e.target.valueAsNumber)}
              />
            </Field>
          );
        }
        return (
          <Field key={setting.key} label={setting.label} htmlFor={id}>
            <Input
              id={id}
              type="text"
              value={String(draft[setting.key] ?? "")}
              onChange={(e) => set(setting.key, e.target.value)}
            />
          </Field>
        );
      })}
      <div className="ext-settings-actions">
        <Button
          variant="primary"
          size="sm"
          disabled={!dirty || busy || broken.length > 0}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save"}
        </Button>
        {dirty && !busy && (
          <Button size="sm" onClick={() => setDraft(saved)}>
            Revert
          </Button>
        )}
        {error && (
          <Text tone="muted" className="ext-settings-error">
            {error}
          </Text>
        )}
      </div>
      <Text tone="faint">
        Applied the next time this extension’s page is opened. A frame already up
        keeps the values it launched with.
      </Text>
    </div>
  );
}

/**
 * What an extension does not get because another extension claims the
 * same thing — a prompt section, a command, an agent. Shown, because
 * "my section is not in the prompt" is otherwise a mystery to whoever
 * installed it.
 */
function SwitchedOff({
  entries,
  title = "Switched off:",
}: {
  entries: { claim: string; reason: string }[];
  title?: string;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="ext-switched-off" role="note">
      <div className="meta">{title}</div>
      <ul>
        {entries.map((entry) => (
          <li key={entry.claim}>
            <code>{entry.claim}</code> <span className="meta">{entry.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Problems({ entries }: { entries: string[] }) {
  if (entries.length === 0) return null;
  return (
    <div className="ext-switched-off" role="note">
      <div className="meta">Working, with a problem its author should fix:</div>
      <ul>
        {entries.map((entry) => (
          <li key={entry}>
            <span className="meta">{entry}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A compact extension card. The whole card is one control: clicking it
 *  opens the extension's own page, the way a plugin card does. Collapsed,
 *  it is just name, version, a coloured state badge, a one-line summary
 *  and a chevron, as in v1.0.7, so the grid reads as a row of cards
 *  rather than a stack of open forms. */
function ExtensionCard({
  extension,
  onOpen,
}: {
  extension: ExtensionSummary;
  onOpen: () => void;
}) {
  // A real line only — the reason it failed, or what its command does.
  // Not the id, which already sits in the foot.
  const desc = extension.reason || extension.menu[0]?.desc || "";
  return (
    <EntityCard
      className="ext-card"
      name={
        <>
          {extension.name}
          {extension.version && <span className="meta"> · {extension.version}</span>}
        </>
      }
      glyph={extension.name}
      label={extension.name}
      onOpen={onOpen}
      action={<span className={stateClass(extension.state)}>{extension.state}</span>}
      description={desc}
      footer={
        <>
          <span className="entity-meta ext-card-id">{extension.id}</span>
          <span className="plugins-chevron-end" aria-hidden="true">
            ›
          </span>
        </>
      }
    />
  );
}

/** One extension in full: its state, why it is not working, what it
 *  contributes, and its settings — the page a card opens onto. */
function ExtensionDetailPage({
  extension,
  onSave,
}: {
  extension: ExtensionSummary;
  onSave: (values: Record<string, Value>) => Promise<void>;
}) {
  const tools = extension.tools ?? [];
  return (
    <div className="entity-detail">
      <EntityHero
        name={extension.name}
        leading={<span className={`plugins-status ${statusDot(extension.state)}`} />}
        meta={
          <>
            <span className="entity-meta">{extension.state}</span>
            {extension.version && <span className="entity-meta">{extension.version}</span>}
            <span className="entity-meta">{extension.id}</span>
          </>
        }
        description={extension.reason}
        actions={
          extension.web_url ? (
            <OpenOnWeb
              url={extension.web_url}
              name={extension.name}
              className={buttonClass("secondary", "sm", "ext-web-link")}
            />
          ) : undefined
        }
      />

      <SwitchedOff entries={extension.switched_off ?? []} />
      <SwitchedOff
        entries={extension.dropped ?? []}
        title="Prompt edits that land nowhere — another extension's override has no such section:"
      />
      {extension.faulty && (
        <div className="ext-switched-off" role="alert">
          <div className="meta">Not responding: {extension.faulty}</div>
        </div>
      )}
      <Problems entries={extension.problems ?? []} />

      {extension.pages.length > 0 && (
        <DetailSection title="Pages" count={extension.pages.length}>
          {extension.pages.map((p) => (
            <div className="plugins-content-row" key={p.kind}>
              <span className="plugins-content-name">{p.label}</span>
              {p.sidebar && <span className="plugins-content-meta">in the sidebar</span>}
            </div>
          ))}
        </DetailSection>
      )}

      {extension.menu.length > 0 && (
        <DetailSection title="Commands" count={extension.menu.length}>
          {extension.menu.map((c) => (
            <div className="plugins-content-row" key={c.command}>
              <code className="plugins-content-name">{c.command}</code>
              <span className="plugins-content-desc">{c.desc}</span>
            </div>
          ))}
        </DetailSection>
      )}

      {tools.length > 0 && (
        <DetailSection title="Tools" count={tools.length}>
          {tools.map((t) => (
            <div className="plugins-content-row" key={t.name}>
              <code className="plugins-content-name">{t.name}</code>
              <span className="plugins-content-desc">{t.hints}</span>
            </div>
          ))}
        </DetailSection>
      )}

      {extension.settings.length > 0 && (
        <DetailSection title="Settings">
          <SettingsForm extension={extension} onSave={onSave} />
        </DetailSection>
      )}
    </div>
  );
}

/** Installed extensions, their state, and their settings. */
export function ExtensionsPanel({
  client,
  extensions,
  onChanged,
  onClose,
}: {
  client: IgniClient;
  extensions: ExtensionSummary[];
  /** The whole list, as `set_extension_settings` returns it. */
  onChanged: (extensions: ExtensionSummary[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<ExtSort>("default");
  const [filterBy, setFilterBy] = useState<ExtFilter>("all");
  const [openMenu, setOpenMenu] = useState<"sort" | "filter" | null>(null);
  // Which extension's page is open, by id. `null` is the grid.
  const [selected, setSelected] = useState<string | null>(null);
  const flow = useMasonry();

  const save = (id: string) => async (values: Record<string, Value>) => {
    const result = await client.rpc<{ extensions: ExtensionSummary[] }>(
      "set_extension_settings",
      { extension_id: id, values },
    );
    onChanged(result.extensions);
  };

  // Resolved live so a settings save (a fresh list) re-reads the open one.
  const current = selected ? (extensions.find((e) => e.id === selected) ?? null) : null;

  // One crumb below "Extensions" while a page is open, so the trail reads
  // "… / Extensions / <name>" and back returns to the grid.
  const levels = useMemo<PanelLevels | undefined>(
    () =>
      current ? { labels: [current.name], onTruncate: () => setSelected(null) } : undefined,
    [current],
  );

  const term = query.trim().toLowerCase();
  const matchesFilter = (e: ExtensionSummary): boolean => {
    if (filterBy === "all") return true;
    if (filterBy === "busy") return e.state !== "ready" && e.state !== "failed";
    return e.state === filterBy;
  };
  let shown = extensions.filter(
    (e) =>
      (!term || e.name.toLowerCase().includes(term) || e.id.toLowerCase().includes(term)) &&
      matchesFilter(e),
  );
  if (sortBy === "name-asc") shown = [...shown].sort((a, b) => a.name.localeCompare(b.name));
  else if (sortBy === "name-desc") shown = [...shown].sort((a, b) => b.name.localeCompare(a.name));

  return (
    <Drawer
      title={current ? current.name : "Extensions"}
      levels={levels}
      // The detail page's hero carries the extension's name.
      titleInBody={!!current}
      onClose={onClose}
      headerExtras={
        !current && extensions.length > 0 ? (
          <div className="page-controls">
            <PanelSearch
              value={query}
              onChange={setQuery}
              label="Search extensions"
              placeholder={`Search ${extensions.length} extension${extensions.length === 1 ? "" : "s"}…`}
            />
            <ControlMenu
              label="Filter"
              icon={<FilterIcon />}
              active={filterBy !== "all"}
              open={openMenu === "filter"}
              onToggle={() => setOpenMenu(openMenu === "filter" ? null : "filter")}
              onClose={() => setOpenMenu(null)}
              options={EXT_FILTERS}
              current={filterBy}
              onPick={setFilterBy}
            />
            <ControlMenu
              label="Sort"
              icon={<SortIcon />}
              active={sortBy !== "default"}
              open={openMenu === "sort"}
              onToggle={() => setOpenMenu(openMenu === "sort" ? null : "sort")}
              onClose={() => setOpenMenu(null)}
              options={EXT_SORTS}
              current={sortBy}
              onPick={setSortBy}
            />
          </div>
        ) : undefined
      }
    >
      {current ? (
        <ExtensionDetailPage extension={current} onSave={save(current.id)} />
      ) : (
        <>
          {extensions.length === 0 && (
            <PageEmpty
              title="No extensions installed"
              hint="They arrive from your organisation's services when you are signed in to igni."
            />
          )}
          {extensions.length > 0 && shown.length === 0 && (
            <PageEmpty title="No extensions match" />
          )}
          <div className="card-grid card-grid--flow" ref={flow}>
            {shown.map((extension) => (
              <ExtensionCard
                key={extension.id}
                extension={extension}
                onOpen={() => setSelected(extension.id)}
              />
            ))}
          </div>
        </>
      )}
    </Drawer>
  );
}
