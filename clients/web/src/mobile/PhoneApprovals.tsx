/**
 * The asks waiting on the person in DocChain (APP-7, `approvals.ts`), at
 * the top of igni mobile's Inbox: one row each, and a tap opens the ask
 * on a page of its own, as igni's other pages come in, with the call laid
 * out as the approval screen lays it out (`PhoneApproval`) and Allow once
 * and Reject at the bottom, under the thumb. Back is a swipe right from
 * anywhere or Android's back button, and a decision sent goes back too.
 *
 * With nothing waiting, the Inbox shows no section at all. A decision
 * sent takes its row off at once; the page keeps the ask it opened with
 * while it goes back.
 */
import { useEffect, useState } from "react";

import {
  closeAsk,
  decide,
  expiryWords,
  needsWords,
  openAsk,
  refreshApprovals,
  useApprovals,
  type Ask,
  type Decision,
} from "./approvals";
import { useDevice } from "./device";
import { haptic } from "./haptics";
import { IosList, IosRow, IosStack, type StackPage } from "./Ios";
import { phonePlatform } from "./mobileApp";
import { PhoneArgs } from "./PhoneApproval";

function titleOf(ask: Ask): string {
  return ask.summary || ask.title || `Allow ${ask.tool}?`;
}

export function PhoneApprovalsInbox({ fullScreen = false }: {
  /** On a screen with no tab bar under it (no cloud igni): an ask's page
   *  takes the whole screen. */
  fullScreen?: boolean;
}) {
  const approvals = useApprovals();
  const device = useDevice();
  // Opening the Inbox reads the list again.
  useEffect(() => {
    void refreshApprovals();
  }, []);

  const footer =
    approvals.problem ||
    (device.kind === "ready" ? "" : "Set up approvals for this phone in Settings to decide from here.");

  return (
    <>
      {approvals.on && approvals.asks.length > 0 && (
        <IosList header="Waiting on You" footer={footer || undefined}>
          {approvals.asks.map((ask) => {
            const expiry = expiryWords(ask);
            return (
              <IosRow
                key={ask.slug}
                title={titleOf(ask)}
                subtitle={expiry ? `${ask.tool} · ${expiry}` : ask.tool}
                chevron
                onClick={() => openAsk(ask.slug)}
              />
            );
          })}
        </IosList>
      )}
      {approvals.on && !approvals.asks.length && approvals.problem && (
        <p className="phone-approvals-problem" role="status">
          {approvals.problem}
        </p>
      )}
      {approvals.open && <AskPage ask={approvals.open} fullScreen={fullScreen} />}
    </>
  );
}

function AskPage({ ask, fullScreen }: { ask: Ask; fullScreen: boolean }) {
  const pages: StackPage[] = [
    // The Inbox is under the page itself: this one only holds its place,
    // so a swipe back shows it at once.
    { key: "inbox", render: () => null },
    { key: `ask:${ask.slug}`, render: (back) => <AskScreen ask={ask} back={back} /> },
  ];
  return (
    <section className={`phone-ask${fullScreen ? " phone-ask--full" : ""}`} aria-label={titleOf(ask)}>
      <IosStack pages={pages} onPop={closeAsk} anywhere />
    </section>
  );
}

function AskScreen({ ask, back }: { ask: Ask; back: () => void }) {
  const { busy, error } = useApprovals();
  const ios = phonePlatform() === "ios";
  const sending = busy === ask.slug;
  const expiry = expiryWords(ask);
  const needs = needsWords(ask, ios);
  // Rejecting asks why first, here at the bottom: DocChain keeps the
  // reason with the decision. Null while not asking.
  const [why, setWhy] = useState<string | null>(null);
  const answer = async (decision: Decision, reason = "") => {
    if (await decide(ask.slug, { decision, reason })) {
      haptic(decision === "approve" ? "allow" : "reject");
      back();
    }
  };

  return (
    <div className="phone-ask-screen">
      <section className="phone-approval phone-approval--page" aria-label={`Allow ${ask.tool}?`}>
        <header className="phone-approval-head">
          <div className="phone-approval-title-row">
            <h2 className="phone-approval-title">Allow {ask.tool}?</h2>
          </div>
          {(expiry || ask.title) && <p className="phone-approval-by">{[ask.title, expiry].filter(Boolean).join(" · ")}</p>}
        </header>
        <div className="phone-approval-body">
          {ask.summary && <p className="phone-approval-summary">{ask.summary}</p>}
          {error?.slug === ask.slug && (
            <p className="phone-approval-refused" role="alert">
              {error.text}
            </p>
          )}
          <PhoneArgs args={ask.input} />
        </div>
        {why === null ? (
          <div className="phone-approval-actions">
            {needs && <p className="phone-approval-needs">{needs}</p>}
            <button type="button" className="phone-approval-allow" disabled={sending} onClick={() => void answer("approve")}>
              Allow once
            </button>
            <button type="button" className="phone-approval-reject" disabled={sending} onClick={() => setWhy("")}>
              Reject
            </button>
          </div>
        ) : (
          <form
            className="phone-approval-actions phone-approval-why"
            onSubmit={(e) => {
              e.preventDefault();
              if (why.trim()) void answer("reject", why);
            }}
          >
            <textarea
              className="phone-approval-why-field"
              aria-label={`Why reject ${ask.tool}?`}
              placeholder="Why reject it?"
              value={why}
              rows={2}
              maxLength={1000}
              autoFocus
              enterKeyHint="send"
              onChange={(e) => setWhy(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (why.trim()) void answer("reject", why);
                }
              }}
            />
            <button type="submit" className="phone-approval-reject" disabled={sending || !why.trim()}>
              Reject
            </button>
            <button type="button" className="phone-approval-plain" disabled={sending} onClick={() => setWhy(null)}>
              Cancel
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
