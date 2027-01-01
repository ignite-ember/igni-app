/**
 * A scheduled task made or changed on a phone: the desktop's TaskEditor
 * (`panels/schedule/TaskEditor.tsx`), which holds the draft and saves it,
 * as iOS's Calendar asks for an event: a sheet with Cancel and Schedule in
 * its bar, each choice a row that says what is picked, what it means under
 * it, and the time zones on a screen of their own.
 */

import { useRef, useState } from "react";

import type { TaskDraft } from "../components/panels/schedule/TaskEditor";
import { RUN_MODE_OPTIONS } from "../components/panels/schedule/runView";
import { IosRow, IosScreen, IosStack, NavButton } from "./Ios";
import { PhoneFieldRow, PhoneForm, PhoneGroup, PhonePickerRow, PhoneTextRow } from "./PhoneForm";
import { phoneConfirm } from "./PhoneConfirm";
import { PhoneSecrets } from "./PhoneSecrets";
import { PhoneSheet } from "./PhoneSheet";
import { PhoneTimeZones, shortZone } from "./PhoneTimeZones";

export interface PhoneTaskFormProps {
  draft: TaskDraft;
  onChange: <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => void;
  /** The project's workflows, by name. */
  workflows: string[];
  /** The VM's secrets; `undefined` where igni cannot list them. */
  secretNames: string[] | null | undefined;
  maxRetries: number;
  /** A task that exists is changed; a new one is scheduled. */
  editing: boolean;
  busy: boolean;
  problem: string;
  onSave: () => void;
  onCancel: () => void;
}

export function PhoneTaskForm({
  draft,
  onChange,
  workflows,
  secretNames,
  maxRetries,
  editing,
  busy,
  problem,
  onSave,
  onCancel,
}: PhoneTaskFormProps) {
  // The time zones, pushed over the form.
  const [picksZone, setPicksZone] = useState(false);
  const workflowNames = [...new Set([...workflows, ...(draft.workflow ? [draft.workflow] : [])])];
  const title = editing ? "Edit task" : "New task";
  // What was typed is asked about before it is thrown away.
  const opened = useRef(draft);
  const leave = async () => {
    const changed = JSON.stringify(opened.current) !== JSON.stringify(draft);
    const sure =
      !changed ||
      (await phoneConfirm({
        title: editing ? "Discard your changes?" : "Discard this new task?",
        action: editing ? "Discard changes" : "Discard task",
        cancel: "Keep editing",
      }));
    if (sure) onCancel();
  };

  const form = (
    <IosScreen
      title={title}
      large={false}
      leading={<NavButton onClick={() => void leave()}>Cancel</NavButton>}
      trailing={
        <NavButton strong disabled={busy} onClick={onSave}>
          {editing ? "Save" : "Schedule"}
        </NavButton>
      }
    >
      <PhoneForm label={title} onSubmit={onSave}>
        {problem && (
          <p className="phone-form-problem phone-form-problem--top" role="alert">
            {problem}
          </p>
        )}
        <PhoneGroup>
          <PhonePickerRow
            label="Runs"
            value={draft.runs}
            options={[
              { key: "prompt", label: "A prompt" },
              { key: "workflow", label: "A workflow" },
            ]}
            onChange={(v) => onChange("runs", v as TaskDraft["runs"])}
          />
          {draft.runs === "prompt" ? (
            <PhoneTextRow
              label="What to do"
              value={draft.description}
              placeholder="What should igni do?"
              onChange={(v) => onChange("description", v)}
            />
          ) : (
            <>
              <PhonePickerRow
                label="Workflow"
                value={draft.workflow}
                options={[{ key: "", label: "Choose" }, ...workflowNames.map((w) => ({ key: w, label: w }))]}
                onChange={(v) => onChange("workflow", v)}
              />
              <PhoneFieldRow
                label="Name"
                beside
                value={draft.description}
                placeholder={draft.workflow || "The workflow's"}
                onChange={(v) => onChange("description", v)}
              />
            </>
          )}
        </PhoneGroup>
        {draft.runs === "workflow" && (
          <PhoneGroup header="Input (JSON)">
            <PhoneTextRow
              label="Its input (JSON)"
              mono
              value={draft.workflowArgs}
              onChange={(v) => onChange("workflowArgs", v)}
            />
          </PhoneGroup>
        )}

        <PhoneGroup
          footer={
            draft.whenKind === "words"
              ? "Say it as you would: every weekday at 9am, or in 30 minutes."
              : "Minute, hour, day, month, weekday: 0 9 * * 1-5 is weekdays at 9."
          }
        >
          {draft.whenKind === "words" ? (
            <PhoneFieldRow
              label="When"
              beside
              value={draft.when}
              placeholder="every day at 9am"
              onChange={(v) => onChange("when", v)}
            />
          ) : (
            <PhoneFieldRow
              label="Cron"
              beside
              mono
              value={draft.cron}
              placeholder="0 9 * * 1-5"
              onChange={(v) => onChange("cron", v)}
            />
          )}
          <PhonePickerRow
            label="Format"
            value={draft.whenKind}
            options={[
              { key: "words", label: "Plain words" },
              { key: "cron", label: "Cron" },
            ]}
            onChange={(v) => onChange("whenKind", v as TaskDraft["whenKind"])}
          />
          <IosRow title="Time zone" detail={shortZone(draft.timeZone)} chevron onClick={() => setPicksZone(true)} />
        </PhoneGroup>

        <PhoneGroup footer={RUN_MODE_OPTIONS.find((o) => o.value === draft.mode)?.desc}>
          <PhonePickerRow
            label="Approvals"
            value={draft.mode}
            options={RUN_MODE_OPTIONS.map((o) => ({ key: o.value, label: o.label }))}
            onChange={(v) => onChange("mode", v as TaskDraft["mode"])}
          />
        </PhoneGroup>

        {secretNames !== undefined && (
          <PhoneSecrets names={secretNames} value={draft.secrets} onChange={(v) => onChange("secrets", v)} />
        )}

        <PhoneGroup>
          <PhonePickerRow
            label="Retries if it fails"
            value={String(draft.retries)}
            options={Array.from({ length: maxRetries + 1 }, (_, n) => ({ key: String(n), label: n ? String(n) : "None" }))}
            onChange={(v) => onChange("retries", Number(v))}
          />
        </PhoneGroup>
      </PhoneForm>
    </IosScreen>
  );

  return (
    <PhoneSheet label={title} onClose={() => void leave()} innerPage={picksZone}>
      <IosStack
        onPop={() => setPicksZone(false)}
        pages={[
          { key: "form", render: () => form },
          ...(picksZone
            ? [
                {
                  key: "zone",
                  render: (back: () => void) => (
                    <PhoneTimeZones
                      value={draft.timeZone}
                      back={title}
                      onBack={back}
                      onPick={(z) => {
                        onChange("timeZone", z);
                        back();
                      }}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
    </PhoneSheet>
  );
}
