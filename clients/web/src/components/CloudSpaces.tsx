import { useState, type FormEvent } from "react";

import type { BackendSnapshot, CloudSpace, SpaceProfile } from "../cloud/backendState";
import { profileText } from "../cloud/backendTexts";
import { host } from "../lib/host";
import { CheckIcon, PencilIcon, TrashIcon } from "./Icons";
import { Button } from "./page/Button";
import "./CloudSpaces.css";

/** The shell calls the picker makes; a test passes its own. */
export interface SpaceActions {
  open: (space: string) => Promise<void>;
  make: (name: string, profileId: string) => Promise<void>;
  rename: (space: string, name: string) => Promise<void>;
  remove: (space: string) => Promise<void>;
}

const SHELL_ACTIONS: SpaceActions = {
  open: (space) => host.openSpace(space),
  make: (name, profileId) => host.makeSpace(name, profileId),
  rename: (space, name) => host.renameSpace(space, name),
  remove: (space) => host.deleteSpace(space),
};

/** igni server's limit on a space's name. */
const NAME_MAX = 64;

/** What the picker shows in place of its list: nothing, or one form. */
type Form = { kind: "none" } | { kind: "new" } | { kind: "rename" | "delete"; space: CloudSpace };
const NONE: Form = { kind: "none" };

/**
 * The person's cloud spaces, under **Cloud** in the composer dock's menu
 * (APP-17). Each is a machine of its own with its own chats, so picking
 * one re-points every window, as the switch does, and this window
 * reloads onto it.
 *
 * Drawn only on the cloud side and only when there is something to pick
 * or make (`spacesVisible`): a person whose one machine is all they may
 * keep sees the menu they always had. igni server decides what is
 * allowed; its refusal is shown in its own words.
 */
export function CloudSpaces({
  backend,
  actions = SHELL_ACTIONS,
}: {
  backend: BackendSnapshot;
  actions?: SpaceActions;
}) {
  const [form, setForm] = useState<Form>(NONE);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!backend.spacesVisible) return null;

  const show = (next: Form) => {
    setForm(next);
    setError("");
  };
  /** Run one shell call; its form closes once it went through. */
  const run = (what: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError("");
    action()
      .then(() => setForm(NONE))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(""));
  };

  return (
    <div className="cloud-spaces" role="group" aria-label="Cloud spaces">
      <div className="cloud-spaces-title">Spaces</div>
      {form.kind === "none" && (
        <>
          {backend.spaces.map((space) => (
            <SpaceRow
              key={space.id}
              space={space}
              open={space.id === backend.space}
              busy={busy}
              onOpen={() => run(space.id, () => actions.open(space.id))}
              onRename={() => show({ kind: "rename", space })}
              onDelete={() => show({ kind: "delete", space })}
            />
          ))}
          {backend.canMakeSpace && (
            <button type="button" className="popup-item dock-action" disabled={busy !== ""} onClick={() => show({ kind: "new" })}>
              <span className="dock-check" />
              <span>New space…</span>
            </button>
          )}
        </>
      )}
      {form.kind === "new" && (
        <NameForm
          label="New space"
          submit="Create"
          busy={busy !== ""}
          profiles={backend.spaceOffer?.profiles ?? []}
          onCancel={() => show(NONE)}
          onSubmit={(name, profile) => run("new", () => actions.make(name, profile))}
        />
      )}
      {form.kind === "rename" && (
        <NameForm
          label={`Rename ${form.space.name}`}
          submit="Rename"
          name={form.space.name}
          busy={busy !== ""}
          onCancel={() => show(NONE)}
          onSubmit={(name) => run("rename", () => actions.rename(form.space.id, name))}
        />
      )}
      {form.kind === "delete" && (
        <div className="cloud-spaces-form" role="alertdialog" aria-label={`Delete ${form.space.name}`}>
          <p className="cloud-spaces-text">
            Delete <strong>{form.space.name}</strong>? Its machine is erased, with its files and chats and anything
            still running there. This can’t be undone.
          </p>
          <div className="cloud-spaces-actions">
            <Button size="sm" autoFocus disabled={busy !== ""} onClick={() => show(NONE)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" busy={busy !== ""} onClick={() => run("delete", () => actions.remove(form.space.id))}>
              Delete space
            </Button>
          </div>
        </div>
      )}
      {error && (
        <span className="backend-switch-error cloud-spaces-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** One space: its name over its profile, a check on the open one. */
function SpaceRow({
  space,
  open,
  busy,
  onOpen,
  onRename,
  onDelete,
}: {
  space: CloudSpace;
  open: boolean;
  busy: string;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="cloud-space-row">
      <button
        type="button"
        role="menuitemradio"
        aria-checked={open}
        className="popup-item cloud-space-open"
        title={space.profileNote || space.name}
        disabled={busy !== ""}
        onClick={() => {
          if (!open) onOpen();
        }}
      >
        <span className="dock-check">{open && <CheckIcon size={11} />}</span>
        <span className="cloud-space-names">
          <span className="cloud-space-name">{space.name}</span>
          {space.profile && <span className="cloud-space-profile">{busy === space.id ? "Opening…" : space.profile}</span>}
        </span>
      </button>
      <span className="cloud-space-tools">
        <Button variant="icon" size="sm" label={`Rename ${space.name}`} disabled={busy !== ""} onClick={onRename}>
          <PencilIcon />
        </Button>
        {!space.isDefault && (
          <Button variant="icon" size="sm" label={`Delete ${space.name}`} disabled={busy !== ""} onClick={onDelete}>
            <TrashIcon />
          </Button>
        )}
      </span>
    </div>
  );
}

/** A name, and for a new space the profile it runs on. */
function NameForm({
  label,
  submit,
  name = "",
  profiles,
  busy,
  onCancel,
  onSubmit,
}: {
  label: string;
  submit: string;
  name?: string;
  /** Offered for a new space; a rename has none to pick. */
  profiles?: SpaceProfile[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (name: string, profileId: string) => void;
}) {
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const typed = String(fields.get("name") ?? "").trim();
    if (typed) onSubmit(typed, String(fields.get("profile") ?? ""));
  };
  return (
    <form className="cloud-spaces-form" aria-label={label} onSubmit={send}>
      <label className="cloud-spaces-field">
        <span>Name</span>
        <input
          name="name"
          className="cloud-spaces-input"
          defaultValue={name}
          maxLength={NAME_MAX}
          required
          autoFocus
          autoComplete="off"
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      {profiles && (
        <label className="cloud-spaces-field">
          <span>Machine</span>
          <span className="cloud-spaces-select">
            <select name="profile" className="cloud-spaces-input">
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {profileText(p)}
                </option>
              ))}
            </select>
          </span>
        </label>
      )}
      <div className="cloud-spaces-actions">
        <Button size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" busy={busy}>
          {submit}
        </Button>
      </div>
    </form>
  );
}
