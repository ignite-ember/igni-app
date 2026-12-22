/** One workflow's own page: what it is, when to reach for it, and each
 *  phase it walks through — the part a card can only hint at. */

import { useState } from "react";

import type { IgniClient } from "../../../protocol/client";
import { SecretsPicker, secretsLabel, useSecretNames, type SecretChoice } from "../../SecretsPicker";
import { Button } from "../../page/Button";
import { PlayGlyph } from "../../page/CardAction";
import { DetailFacts } from "../../page/DetailFacts";
import { DetailSection } from "../../page/DetailSection";
import { EntityHero } from "../../page/EntityHero";
import { HeroChip } from "../../page/HeroChip";
import { phaseCount, workflowSource, type WorkflowMeta } from "./workflowsView";

export function WorkflowDetail({
  workflow,
  client,
  onRun,
}: {
  workflow: WorkflowMeta;
  /** For the VM's secret names; left out, no secrets choice is drawn. */
  client?: Pick<IgniClient, "rpc">;
  /** ``secrets``: the run's own choice, ``null`` for the workflow's. */
  onRun: (secrets: SecretChoice) => void;
}) {
  const phases = workflow.phases ?? [];
  const own = workflow.secrets ?? null;
  const [secrets, setSecrets] = useState<SecretChoice>(own);
  const changed = JSON.stringify(secrets) !== JSON.stringify(own);
  return (
    <div className="entity-detail workflow-detail">
      <EntityHero
        name={workflow.name ?? "(unnamed)"}
        meta={<span className="entity-meta">{phaseCount(workflow)}</span>}
        description={workflow.description}
        chips={<HeroChip>{workflowSource(workflow)}</HeroChip>}
        actions={
          <Button variant="primary" icon={<PlayGlyph size={10} />} onClick={() => onRun(changed ? secrets : null)}>
            Run
          </Button>
        }
      />
      {workflow.whenToUse && (
        <DetailSection title="When to use">
          <p className="workflow-detail-text">{workflow.whenToUse}</p>
        </DetailSection>
      )}
      {phases.length > 0 && (
        <DetailSection title="Phases" count={phases.length}>
          <ol className="workflow-steps">
            {phases.map((p, i) => (
              <li className="workflow-step" key={`${p.title ?? i}-${i}`}>
                <span className="workflow-step-num" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="workflow-step-body">
                  <div className="workflow-step-title">
                    {p.title ?? `Phase ${i + 1}`}
                    {p.model && <span className="entity-meta">{p.model}</span>}
                  </div>
                  {p.detail && <div className="workflow-step-detail">{p.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
        </DetailSection>
      )}
      {client && <WorkflowSecrets client={client} own={own} value={secrets} onChange={setSecrets} />}
      {workflow.path && (
        <DetailSection title="Source">
          <DetailFacts facts={[{ label: "File", value: workflow.path, mono: true }]} />
        </DetailSection>
      )}
    </div>
  );
}

/** Which secrets the next run may use: the workflow's own choice to
 *  start with, changed for this run only. Not drawn until the VM's
 *  secret names are read, nor for a backend that cannot list them. */
function WorkflowSecrets({
  client,
  own,
  value,
  onChange,
}: {
  client: Pick<IgniClient, "rpc">;
  own: SecretChoice;
  value: SecretChoice;
  onChange: (next: SecretChoice) => void;
}) {
  const names = useSecretNames(client);
  // Drawn once the backend says it can scope secrets: an older one
  // refuses the listing, and the section never flashes up for it.
  if (!names) return null;
  return (
    <DetailSection title="Secrets">
      <p className="detail-note">
        The workflow's own: {secretsLabel(own)}. A change here holds for the next run only.
      </p>
      <SecretsPicker
        names={names}
        value={value}
        onChange={onChange}
        label="Secrets the next run may use"
        allowAll={own === null}
      />
    </DetailSection>
  );
}
