/**
 * A scheduled task made or changed on a phone: the desktop's TaskEditor
 * (`panels/schedule/TaskEditor.tsx`), which holds the draft and saves it,
 * drawn as an iOS form. What a choice means is written on its row, where
 * the desktop has it in a tooltip.
 */

import type { TaskDraft } from "../components/panels/schedule/TaskEditor";
import { RUN_MODE_OPTIONS } from "../components/panels/schedule/runView";
import { TimeZonePicker } from "../components/TimeZonePicker";
import { IosSegmented } from "./Ios";
import {
  PhoneChoices,
  PhoneFieldRow,
  PhoneForm,
  PhoneFormActions,
  PhoneGroup,
  PhonePickerRow,
  PhoneTextRow,
} from "./PhoneForm";
import { PhoneSecrets } from "./PhoneSecrets";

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
  const workflowNames = [...new Set([...workflows, ...(draft.workflow ? [draft.workflow] : [])])];
  return (
    <PhoneForm label={editing ? "Change the task" : "New task"} onSubmit={onSave}>
      <div className="phone-form-segments">
        <IosSegmented
          label="It runs"
          options={[
            { key: "prompt", label: "A prompt" },
            { key: "workflow", label: "A workflow" },
          ]}
          value={draft.runs}
          onChange={(v) => onChange("runs", v)}
        />
      </div>
      {draft.runs === "prompt" ? (
        <PhoneGroup header="What to do">
          <PhoneTextRow
            label="What to do"
            value={draft.description}
            placeholder="Summarise new vendor findings for the risk team"
            onChange={(v) => onChange("description", v)}
          />
        </PhoneGroup>
      ) : (
        <>
          <PhoneGroup>
            <PhonePickerRow
              label="Workflow"
              value={draft.workflow}
              options={[{ key: "", label: "Pick a workflow" }, ...workflowNames.map((w) => ({ key: w, label: w }))]}
              onChange={(v) => onChange("workflow", v)}
            />
            <PhoneFieldRow
              label="Listed as"
              value={draft.description}
              placeholder={draft.workflow || "The workflow's name"}
              onChange={(v) => onChange("description", v)}
            />
          </PhoneGroup>
          <PhoneGroup header="Its input (JSON)">
            <PhoneTextRow
              label="Its input (JSON)"
              mono
              value={draft.workflowArgs}
              onChange={(v) => onChange("workflowArgs", v)}
            />
          </PhoneGroup>
        </>
      )}

      <div className="phone-form-segments">
        <IosSegmented
          label="When"
          options={[
            { key: "words", label: "In words" },
            { key: "cron", label: "Cron" },
          ]}
          value={draft.whenKind}
          onChange={(v) => onChange("whenKind", v)}
        />
      </div>
      <PhoneGroup header="When">
        {draft.whenKind === "words" ? (
          <PhoneFieldRow
            label="When, in words"
            hideLabel
            value={draft.when}
            placeholder="every weekday at 9am"
            onChange={(v) => onChange("when", v)}
          />
        ) : (
          <PhoneFieldRow
            label="Cron expression"
            hideLabel
            mono
            value={draft.cron}
            placeholder="0 9 * * 1-5"
            onChange={(v) => onChange("cron", v)}
          />
        )}
        <div className="ios-row phone-form-field phone-form-zone">
          <label className="phone-form-label" htmlFor="phone-task-zone">
            Time zone
          </label>
          <TimeZonePicker id="phone-task-zone" value={draft.timeZone} onChange={(z) => onChange("timeZone", z)} />
        </div>
      </PhoneGroup>

      <PhoneGroup>
        <PhonePickerRow
          label="Retries if it fails"
          value={String(draft.retries)}
          options={Array.from({ length: maxRetries + 1 }, (_, n) => ({ key: String(n), label: n ? String(n) : "None" }))}
          onChange={(v) => onChange("retries", Number(v))}
        />
      </PhoneGroup>

      <PhoneGroup header="Approvals">
        <PhoneChoices
          label="Approvals"
          options={RUN_MODE_OPTIONS.map((o) => ({ key: o.value, label: o.label, desc: o.desc }))}
          picked={[draft.mode]}
          onPick={(v) => onChange("mode", v)}
        />
      </PhoneGroup>

      {secretNames !== undefined && (
        <PhoneSecrets names={secretNames} value={draft.secrets} onChange={(v) => onChange("secrets", v)} />
      )}

      <PhoneFormActions save={editing ? "Save" : "Schedule"} busy={busy} problem={problem} onCancel={onCancel} />
    </PhoneForm>
  );
}
