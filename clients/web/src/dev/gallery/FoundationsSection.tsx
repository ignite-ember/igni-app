/**
 * Foundations: the theme's tokens (both themes, read from theme.css
 * itself), the type scale, spacing and radii, every icon, and the small
 * controls every page is built from.
 */

import { useState, type ComponentType } from "react";
import { Banner, Field, Input, Monogram, Select, Skeleton, Status, Switch, Text, Tooltip } from "@ignite-ember/ui-react";

import themeCss from "../../theme.css?raw";
import { BotAvatar } from "../../components/BotAvatar";
import { BrandMark } from "../../components/BrandMark";
import { CatSwitch } from "../../components/CatSwitch";
import { EntityGlyph } from "../../components/EntityGlyph";
import { FileTypeIcon } from "../../components/FileTypeIcon";
import * as Icons from "../../components/Icons";
import { CategoryIcon, NAMED_ICON_PATHS, NamedIcon, SeverityIcon, StatusIcon } from "../../components/Icons";
import { MentionChip } from "../../components/MentionChip";
import { CardAction, PlayGlyph } from "../../components/page/CardAction";
import { Button } from "../../components/page/Button";
import { HeroChip } from "../../components/page/HeroChip";
import { PageHeaderControls } from "../../components/page/PageHeaderControls";
import { PageTabs } from "../../components/page/PageTabs";
import { ControlMenu } from "../../components/panels/ControlMenu";
import { EventIcon, ScriptIcon, WebhookIcon } from "../../components/panels/hooks/HookIcons";
import { PlugGlyph } from "../../components/panels/mcp/McpParts";
import { CATEGORY_GLYPH, CategoryIcon as PluginCategoryIcon } from "../../components/panels/plugins/categoryIcon";
import { PanelSearch } from "../../components/panels/PanelSearch";
import { ProcessGlyph } from "../../components/panels/watcher/WatcherRow";
import { AutoApproveSwitch, ModeBadge } from "../../components/StatusBits";
import { ModeChip } from "../../components/composer/ModeChip";
import { ThemeToggle } from "../../components/ThemeToggle";
import type { AvatarLook } from "../../chat/botAvatarLook";
import type { CategoryKey } from "../../notifications/category";
import { GalleryGroup, GalleryItem, GallerySection } from "./kit";

// ── Tokens, read from theme.css ─────────────────────────────────────

type TokenMap = Record<string, string>;

/** The declarations of every top-level block whose selector is exactly
 *  `selector` — the dark palette is `:root`, the light one the
 *  `[data-theme="light"]` block. */
function declarationsOf(css: string, match: (selector: string) => boolean): TokenMap {
  const out: TokenMap = {};
  const block = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(block)) {
    const selector = m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (!match(selector)) continue;
    const body = m[2].replace(/\/\*[\s\S]*?\*\//g, "");
    for (const d of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

const firstSelector = (s: string) => s.split(",")[0].trim();
const DARK: TokenMap = {
  ...declarationsOf(themeCss, (s) => s === ":root"),
  ...declarationsOf(themeCss, (s) => s === ".activity-group"),
};
const LIGHT: TokenMap = {
  ...declarationsOf(themeCss, (s) => firstSelector(s) === ':root[data-theme="light"]'),
  ...declarationsOf(themeCss, (s) => firstSelector(s) === ':root[data-theme="light"] .activity-group'),
};

/** A token's value with its `var()` references resolved in one theme. */
function resolve(value: string, theme: TokenMap, depth = 0): string {
  if (depth > 6) return value;
  return value.replace(/var\((--[a-z0-9-]+)\)/g, (whole, name: string) => {
    const v = theme[name] ?? DARK[name];
    return v ? resolve(v, theme, depth + 1) : whole;
  });
}

const NOT_COLOUR = /^--(text-|space-|radius|shadow|font|col$|sidebar|fade|top-|page-|activity-bg$|kind$)/;
const COLOUR_TOKENS = Object.keys(DARK).filter(
  (name) => !NOT_COLOUR.test(name) && /^(#|rgb|hsl|color-mix|linear-gradient|var\()/.test(DARK[name]),
);

function Swatches({ names }: { names: string[] }) {
  return (
    <div>
      <div className="gallery-swatch-head">
        <span>dark</span>
        <span>light</span>
        <span>token</span>
      </div>
      <div className="gallery-swatches">
        {names.map((name) => {
          const dark = resolve(DARK[name], DARK);
          const light = resolve(LIGHT[name] ?? DARK[name], { ...DARK, ...LIGHT });
          return (
            <div className="gallery-swatch" key={name} title={`${name}\ndark: ${DARK[name]}\nlight: ${LIGHT[name] ?? "(same)"}`}>
              <span className="gallery-swatch-chip" style={{ background: dark }} />
              <span className="gallery-swatch-chip" style={{ background: light }} />
              <span>
                <span className="gallery-swatch-name">{name}</span>
                <br />
                <span className="gallery-swatch-values">
                  {DARK[name].length > 18 ? "gradient / mix" : DARK[name]}
                  {LIGHT[name] && LIGHT[name] !== DARK[name] ? ` · ${LIGHT[name].length > 18 ? "…" : LIGHT[name]}` : ""}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const byPrefix = (prefix: string) => Object.keys(DARK).filter((n) => n.startsWith(prefix));
const SURFACES = COLOUR_TOKENS.filter((n) => /^--(bg|fg|border|scroll)/.test(n));
const ACCENTS = COLOUR_TOKENS.filter((n) => /^--(igni|accent|success|danger|warning)/.test(n));
const HUES = COLOUR_TOKENS.filter((n) => /^--(notify|kind|step)/.test(n));
const OTHER = COLOUR_TOKENS.filter((n) => !SURFACES.includes(n) && !ACCENTS.includes(n) && !HUES.includes(n));

// ── Icons ───────────────────────────────────────────────────────────

/** Every icon in Icons.tsx that draws with no arguments. */
const PLAIN_ICONS = Object.entries(Icons)
  .filter(
    ([name, value]) =>
      typeof value === "function" &&
      /Icon$/.test(name) &&
      !["StatusIcon", "NamedIcon", "SeverityIcon", "CategoryIcon"].includes(name),
  )
  .map(([name, value]) => [name, value as ComponentType<{ size?: number }>] as const);

const CATEGORY_KEYS: CategoryKey[] = ["approval", "failed", "done", "background", "people", "update", "extension", "notice"];
const FILE_SAMPLES = ["photo.png", "report.pdf", "main.ts", "config.json", "README.md", "build.zip", "demo.mp4", "voice.mp3", "deploy.sh", "data.bin"];
const AVATAR_LOOKS: AvatarLook[] = [
  { state: "idle", mood: "neutral" },
  { state: "thinking", mood: "neutral" },
  { state: "working", mood: "neutral" },
  { state: "waiting", mood: "neutral" },
  { state: "blocked", mood: "neutral" },
  { state: "done", mood: "happy" },
];

function IconCell({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="gallery-icon-cell">
      {children}
      <span>{name}</span>
    </div>
  );
}

// ── Interactive bits that need a little state ───────────────────────

function TabsSample() {
  const [tab, setTab] = useState<"installed" | "marketplace" | "sources">("installed");
  return (
    <PageTabs
      tabs={[
        { key: "installed", label: "Installed", count: 4 },
        { key: "marketplace", label: "Marketplace", count: 128 },
        { key: "sources", label: "Sources" },
      ]}
      current={tab}
      onSelect={setTab}
    />
  );
}

function HeaderControlsSample() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "on" | "off">("all");
  const [sort, setSort] = useState<"name" | "recent">("name");
  return (
    <PageHeaderControls
      search={{ value: q, onChange: setQ, placeholder: "Search skills", label: "Search skills" }}
      filter={{
        options: [
          { key: "all", label: "All" },
          { key: "on", label: "Enabled" },
          { key: "off", label: "Disabled" },
        ],
        current: filter,
        onPick: setFilter,
      }}
      sort={{
        options: [
          { key: "name", label: "Name" },
          { key: "recent", label: "Recently used" },
        ],
        current: sort,
        onPick: setSort,
      }}
      refresh={{ onClick: () => {}, label: "Refresh" }}
      settings={{ onClick: () => {}, label: "Settings" }}
      add={{ onClick: () => {}, label: "Add a skill", text: "Add" }}
    />
  );
}

function ControlMenuOpen() {
  const [current, setCurrent] = useState<"name" | "recent" | "size">("recent");
  return (
    <div style={{ minHeight: 170, display: "flex", justifyContent: "flex-end", alignItems: "flex-start" }}>
      <ControlMenu
        label="Sort"
        icon={<Icons.SortIcon />}
        active
        open
        onToggle={() => {}}
        onClose={() => {}}
        options={[
          { key: "name", label: "Name" },
          { key: "recent", label: "Recently used" },
          { key: "size", label: "Size" },
        ]}
        current={current}
        onPick={setCurrent}
      />
    </div>
  );
}

function SearchSamples() {
  const [q, setQ] = useState("figma");
  const [closed, setClosed] = useState("");
  return (
    <div className="gallery-row">
      <PanelSearch value={closed} onChange={setClosed} placeholder="Search MCPs" label="Search MCPs" />
      <PanelSearch value={q} onChange={setQ} placeholder="Search extensions" label="Search extensions" />
    </div>
  );
}

function FloorControls() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [quality, setQuality] = useState("high");
  return (
    <div className="gallery-stack" style={{ maxWidth: 320 }}>
      <Switch checked={on} onChange={setOn} label="Export on save" />
      <Switch checked={off} onChange={setOff} label="Check every hour" />
      <Field label="Team URL" htmlFor="gallery-team-url" hint="Where the boards live.">
        <Input id="gallery-team-url" defaultValue="https://figma.com/team/acme" />
      </Field>
      <Field label="Export quality" htmlFor="gallery-quality">
        <Select id="gallery-quality" value={quality} onChange={(e) => setQuality(e.target.value)}>
          <option value="low">low</option>
          <option value="medium">medium</option>
          <option value="high">high</option>
        </Select>
      </Field>
      <Field label="Check every (min)" htmlFor="gallery-poll" error="Must be at least 5.">
        <Input id="gallery-poll" defaultValue="2" />
      </Field>
    </div>
  );
}

function ModeSwitches() {
  const [mode, setMode] = useState("default");
  return (
    <div className="gallery-row">
      <AutoApproveSwitch mode={mode} onToggle={(next) => setMode(next ? "bypassPermissions" : "default")} />
      <AutoApproveSwitch mode="bypassPermissions" onToggle={() => {}} />
    </div>
  );
}

// ── The section ─────────────────────────────────────────────────────

export function FoundationsSection() {
  return (
    <GallerySection
      id="foundations"
      title="Foundations"
      lede="The tokens every surface is painted with — both themes side by side, read from theme.css itself — then the type, spacing and radius scales, every icon, and the small controls the pages are built from."
    >
      <GalleryGroup title="Colour tokens">
        <GalleryItem name="Surfaces and text" path="theme.css" wide>
          <Swatches names={SURFACES} />
        </GalleryItem>
        <GalleryItem name="Brand and status" path="theme.css" wide>
          <Swatches names={ACCENTS} />
        </GalleryItem>
        <GalleryItem name="Category and step hues" path="theme.css" wide>
          <Swatches names={HUES} />
        </GalleryItem>
        {OTHER.length > 0 && (
          <GalleryItem name="Other colours" path="theme.css" wide>
            <Swatches names={OTHER} />
          </GalleryItem>
        )}
      </GalleryGroup>

      <GalleryGroup title="Type, spacing, radii">
        <GalleryItem name="Type scale" path="theme.css (--text-*)">
          <div className="gallery-stack">
            {byPrefix("--text-").map((name) => (
              <div className="gallery-token-row" key={name}>
                <span>
                  {name} · {DARK[name]}
                </span>
                <span style={{ fontSize: `var(${name})`, color: "var(--fg)", fontFamily: "var(--font-ui)", lineHeight: 1.2 }}>
                  Ember
                </span>
              </div>
            ))}
            <div className="gallery-token-row">
              <span>--font-mono</span>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--fg)" }}>npm run lint</span>
            </div>
          </div>
        </GalleryItem>
        <GalleryItem name="Spacing scale" path="theme.css (--space-*)">
          <div className="gallery-stack">
            {byPrefix("--space-").map((name) => (
              <div className="gallery-token-row" key={name}>
                <span>
                  {name} · {DARK[name]}
                </span>
                <span style={{ width: `var(${name})`, height: 12, background: "var(--accent)", borderRadius: 2 }} />
              </div>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="Radii and shadow" path="theme.css (--radius-*, --shadow-pop)">
          <div className="gallery-row" style={{ gap: 16 }}>
            {[...byPrefix("--radius"), "--shadow-pop"].map((name) => (
              <div key={name} style={{ display: "grid", justifyItems: "center", gap: 6 }}>
                <span
                  style={{
                    width: 56,
                    height: 56,
                    background: "var(--bg-raised)",
                    border: "1px solid var(--border)",
                    borderRadius: name.startsWith("--radius") ? `var(${name})` : "var(--radius)",
                    boxShadow: name === "--shadow-pop" ? "var(--shadow-pop)" : undefined,
                  }}
                />
                <span className="gallery-caption-path" style={{ fontSize: 10 }}>
                  {name}
                </span>
              </div>
            ))}
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Icons">
        <GalleryItem name="Icon set" path="components/Icons.tsx" wide>
          <div className="gallery-icon-grid">
            {PLAIN_ICONS.map(([name, Icon]) => (
              <IconCell key={name} name={name}>
                <Icon size={18} />
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="NamedIcon" path="components/Icons.tsx" wide>
          <div className="gallery-icon-grid">
            {Object.keys(NAMED_ICON_PATHS).map((name) => (
              <IconCell key={name} name={name}>
                <NamedIcon name={name} size={18} />
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="StatusIcon · SeverityIcon" path="components/Icons.tsx">
          <div className="gallery-icon-grid">
            {["running", "completed", "failed", "cancelled", "timeout", "queued"].map((s) => (
              <IconCell key={s} name={s}>
                <StatusIcon status={s} size={14} />
              </IconCell>
            ))}
            {(["info", "success", "warning", "error"] as const).map((s) => (
              <IconCell key={s} name={s}>
                <SeverityIcon severity={s} size={18} />
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="CategoryIcon (notifications)" path="components/Icons.tsx">
          <div className="gallery-icon-grid">
            {CATEGORY_KEYS.map((key) => (
              <IconCell key={key} name={key}>
                <span style={{ color: `var(--notify-hue-${key})` }}>
                  <CategoryIcon category={key} size={18} />
                </span>
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="CategoryIcon (plugins)" path="components/panels/plugins/categoryIcon.tsx" wide>
          <div className="gallery-icon-grid">
            {[...Object.keys(CATEGORY_GLYPH), "anything-else"].map((key) => (
              <IconCell key={key} name={key}>
                <PluginCategoryIcon category={key} size={18} />
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="FileTypeIcon" path="components/FileTypeIcon.tsx">
          <div className="gallery-icon-grid">
            {FILE_SAMPLES.map((name) => (
              <IconCell key={name} name={name}>
                <FileTypeIcon name={name} size={22} />
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="Page glyphs" path="components/panels/hooks/HookIcons.tsx · mcp/McpParts.tsx · watcher/WatcherRow.tsx · page/CardAction.tsx">
          <div className="gallery-icon-grid">
            <IconCell name="EventIcon">
              <EventIcon size={18} />
            </IconCell>
            <IconCell name="ScriptIcon">
              <ScriptIcon />
            </IconCell>
            <IconCell name="WebhookIcon">
              <WebhookIcon />
            </IconCell>
            <IconCell name="PlugGlyph">
              <PlugGlyph />
            </IconCell>
            <IconCell name="PlugGlyph off">
              <PlugGlyph off />
            </IconCell>
            <IconCell name="PlayGlyph">
              <PlayGlyph size={14} />
            </IconCell>
            <IconCell name="ProcessGlyph running">
              <ProcessGlyph running size={30} />
            </IconCell>
            <IconCell name="ProcessGlyph done">
              <ProcessGlyph running={false} size={30} />
            </IconCell>
          </div>
        </GalleryItem>
        <GalleryItem name="BrandMark · FlameIcon" path="components/BrandMark.tsx">
          <div className="gallery-row">
            <BrandMark mark={null} size={16} />
            <BrandMark mark={null} size={24} />
            <BrandMark mark={null} size={40} />
          </div>
        </GalleryItem>
        <GalleryItem name="BotAvatar" path="components/BotAvatar.tsx" note="The sidebar's cat in each state; WebGL draws it where the machine has a GPU.">
          <div className="gallery-icon-grid">
            {AVATAR_LOOKS.map((look) => (
              <IconCell key={look.state} name={look.state}>
                <BotAvatar look={look} size={36} />
              </IconCell>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="EntityGlyph · Monogram" path="components/EntityGlyph.tsx · ui-react Monogram">
          <div className="gallery-row">
            <EntityGlyph name="figma-bridge" />
            <EntityGlyph name="Sentry Alerts" size={30} />
            <EntityGlyph name="postgres" size={24} />
            <Monogram name="Ada Lovelace" size={28} />
            <Monogram name="Grace Hopper" size={28} />
            <Monogram name="ci@acme.dev" size={20} />
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Buttons">
        <GalleryItem name="Button — variants × sizes" path="components/page/Button.tsx" wide>
          <div className="gallery-stack">
            {(["md", "sm"] as const).map((size) => (
              <div className="gallery-row" key={size}>
                <span className="gallery-caption-path" style={{ width: 28 }}>
                  {size}
                </span>
                <Button variant="primary" size={size}>
                  Install
                </Button>
                <Button variant="secondary" size={size}>
                  Cancel
                </Button>
                <Button variant="danger" size={size}>
                  Uninstall
                </Button>
                <Button variant="primary" size={size} icon={<NamedIcon name="plus" size={12} />}>
                  Add
                </Button>
                <Button variant="secondary" size={size} chevron>
                  Sort
                </Button>
                <Button variant="icon" size={size} label="Refresh">
                  <Icons.RefreshIcon />
                </Button>
                <Button variant="icon" size={size} label="Settings">
                  <Icons.GearIcon />
                </Button>
              </div>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="Button — states" path="components/page/Button.tsx">
          <div className="gallery-row">
            <Button variant="primary" busy>
              Installing
            </Button>
            <Button variant="primary" disabled>
              Disabled
            </Button>
            <Button variant="secondary" disabled>
              Disabled
            </Button>
            <Button variant="icon" label="Filter" active>
              <Icons.FilterIcon />
            </Button>
            <Button variant="icon" label="Refreshing" busy>
              <Icons.RefreshIcon />
            </Button>
          </div>
        </GalleryItem>
        <GalleryItem name="CardAction" path="components/page/CardAction.tsx">
          <div className="gallery-row">
            <CardAction label="Run /commit" onClick={() => {}} />
            <CardAction label="Running" busy onClick={() => {}} />
            <CardAction label="Remove" danger onClick={() => {}}>
              <Icons.TrashIcon />
            </CardAction>
            <CardAction label="Disabled" disabled onClick={() => {}} />
          </div>
        </GalleryItem>
        <GalleryItem name="ThemeToggle" path="components/ThemeToggle.tsx" note="Live: this one switches the whole page.">
          <ThemeToggle />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Chips, badges, switches">
        <GalleryItem name=".chip" path="theme.css (.chip)">
          <div className="gallery-row">
            <button className="chip" type="button">
              Open sheet
            </button>
            <button className="chip" type="button">
              <Icons.FolderIcon /> igni-app
            </button>
          </div>
        </GalleryItem>
        <GalleryItem name="HeroChip" path="components/page/HeroChip.tsx">
          <div className="gallery-row">
            <HeroChip>github.com/acme/tools</HeroChip>
            <HeroChip>3 tools</HeroChip>
            <HeroChip title="Arguments">[issue]</HeroChip>
          </div>
        </GalleryItem>
        <GalleryItem name="MentionChip" path="components/MentionChip.tsx">
          <div className="gallery-row">
            <MentionChip path="src/main.py" />
            <MentionChip path="clients/web/src/theme.css" />
          </div>
        </GalleryItem>
        <GalleryItem name="ModeBadge" path="components/StatusBits.tsx">
          <div className="gallery-row">
            {["plan", "acceptEdits", "dontAsk", "bypassPermissions"].map((m) => (
              <ModeBadge key={m} mode={m} />
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="ModeChip" path="components/composer/ModeChip.tsx" oldLook note="The composer footer's permission-mode chip; click to open its menu.">
          <div className="gallery-row" style={{ minHeight: 40 }}>
            <ModeChip permissionMode="default" />
            <ModeChip permissionMode="acceptEdits" />
            <ModeChip permissionMode="plan" />
          </div>
        </GalleryItem>
        <GalleryItem name="Status · Tooltip · Banner · Text" path="ui-react (Status, Tooltip, Banner, Text)">
          <div className="gallery-stack">
            <div className="gallery-row">
              <Status state="READY" />
              <Status state="PREPARING" />
              <Status state="DISABLED" />
              <Status state="FAILED" />
              <Tooltip text="A floor tooltip">
                <button className="chip" type="button">
                  Hover me
                </button>
              </Tooltip>
            </div>
            <Banner tone="warning">Token expires in 3 days.</Banner>
            <Banner tone="danger">Token rejected by the Sentry API.</Banner>
            <Text tone="muted">Muted text</Text>
            <Text tone="faint">Faint text</Text>
          </div>
        </GalleryItem>
        <GalleryItem name="AutoApproveSwitch" path="components/StatusBits.tsx">
          <ModeSwitches />
        </GalleryItem>
        <GalleryItem name="CatSwitch" path="components/CatSwitch.tsx" note="The account menu's cat switch; live.">
          <CatSwitch />
        </GalleryItem>
        <GalleryItem name="Skeleton" path="ui-react Skeleton">
          <div className="gallery-stack">
            <Skeleton.Line width="60%" height={13} />
            <Skeleton.Line width="90%" height={11} />
            <Skeleton.Block width={34} height={34} />
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Inputs, selects, tabs, menus">
        <GalleryItem name="Switch · Field · Input · Select" path="ui-react (as ExtensionsPanel uses them)">
          <FloorControls />
        </GalleryItem>
        <GalleryItem name="PanelSearch" path="components/panels/PanelSearch.tsx" note="Closed (the icon) and open with a query.">
          <SearchSamples />
        </GalleryItem>
        <GalleryItem name="PageTabs" path="components/page/PageTabs.tsx" oldLook note="The old look is the count pill.">
          <TabsSample />
        </GalleryItem>
        <GalleryItem name="PageHeaderControls" path="components/page/PageHeaderControls.tsx">
          <HeaderControlsSample />
        </GalleryItem>
        <GalleryItem name="ControlMenu (open)" path="components/panels/ControlMenu.tsx">
          <ControlMenuOpen />
        </GalleryItem>
      </GalleryGroup>
    </GallerySection>
  );
}
