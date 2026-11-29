/** The panels' shape while the first read is in flight: two groups,
 *  each with a row of placeholder cards. */

import { Skeleton } from "@ignite-ember/ui-react";

export function AgentGroupsSkeleton() {
  return (
    <div className="agent-groups">
      {[0, 1].map((group) => (
        <section className="agent-group" key={group}>
          <header className="agent-group-head">
            <Skeleton.Line width={96} height={13} />
          </header>
          <div className="agent-group-row">
            {[0, 1, 2].map((card) => (
              <div className="entity-card entity-card--stacked" key={card}>
                <Skeleton.Block height={38} width={38} />
                <div className="entity-card-body">
                  <Skeleton.Line width="65%" height={13} />
                  <Skeleton.Line width="100%" height={11} style={{ marginTop: 10 }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
