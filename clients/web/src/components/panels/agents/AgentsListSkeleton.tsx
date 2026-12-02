/** The list's shape while the first read is in flight: a heading and a
 *  few placeholder rows. */

import { Skeleton } from "@ignite-ember/ui-react";

export function AgentsListSkeleton() {
  return (
    <div className="agent-list" aria-busy="true">
      <section className="agent-section">
        <div className="agent-section-title">
          <Skeleton.Line width={96} height={13} />
        </div>
        {[0, 1, 2].map((row) => (
          <div className="agent-head is-placeholder" key={row}>
            <div className="agent-head-body">
              <Skeleton.Line width="35%" height={13} />
              <Skeleton.Line width="70%" height={11} style={{ marginTop: 8 }} />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
