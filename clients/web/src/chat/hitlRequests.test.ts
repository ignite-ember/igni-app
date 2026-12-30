import { describe, expect, it } from "vitest";

import type { HITLRequest } from "../protocol/messages";
import { HitlRequests, type OpenApprovals } from "./hitlRequests";

function approvals() {
  let open: OpenApprovals = null;
  const requests = new HitlRequests((next) => {
    open = typeof next === "function" ? next(open) : next;
  });
  return { requests, open: () => open };
}

const req = (id: string, extra: Partial<HITLRequest> = {}) =>
  ({ requirement_id: id, tool_name: "run_shell_command", agent_path: [], ...extra }) as HITLRequest;

describe("HitlRequests", () => {
  it("a second pause adds its approvals to the open ones", () => {
    const h = approvals();
    h.requests.show([req("a")]);
    h.requests.show([req("b"), req("c")]);
    expect(h.open()?.map((r) => r.requirement_id)).toEqual(["a", "b", "c"]);
    expect(h.requests.open).toEqual(h.open());
  });

  it("a pause naming an open approval again replaces it in place", () => {
    const h = approvals();
    h.requests.show([req("a"), req("b", { details: "old" })]);
    h.requests.show([req("b", { details: "new" })]);
    expect(h.open()).toEqual([req("a"), req("b", { details: "new" })]);
  });

  it("an empty pause leaves nothing open when nothing was", () => {
    const h = approvals();
    h.requests.show([]);
    expect(h.open()).toBeNull();
  });

  it("resolved drops one, clear drops all", () => {
    const h = approvals();
    h.requests.show([req("a"), req("b")]);
    h.requests.resolved("a");
    expect(h.open()).toEqual([req("b")]);
    h.requests.show([req("c")]);
    h.requests.clear();
    expect(h.open()).toBeNull();
  });
});

describe("HitlRequests — an answer the backend may refuse", () => {
  const edit = { requirement_id: "a", action: "confirm", choice: "once", edited_args: { x: 2 } } as const;

  it("answer closes the dialog; a refusal opens every request of it again, the edited one saying why", () => {
    const h = approvals();
    h.requests.show([req("a", { tool_args: { x: 1 } }), req("b")]);
    h.requests.answer([edit, { requirement_id: "b", action: "reject", choice: "" }]);
    expect(h.open()).toBeNull();
    expect(h.requests.refused("x must be odd")).toBe(true);
    expect(h.open()).toEqual([
      { ...req("a", { tool_args: { x: 1 } }), edit_refused: "x must be odd", edit_draft: { x: 2 } },
      { ...req("b"), edit_refused: undefined, edit_draft: undefined },
    ]);
    // Brought back once: a second refusal has nothing to bring back.
    expect(h.requests.refused("again")).toBe(false);
  });

  it("an answer without edits is kept too, for a yes only the phone may give", () => {
    const h = approvals();
    h.requests.show([req("a")]);
    h.requests.answer([{ requirement_id: "a", action: "confirm", choice: "once" }]);
    expect(h.requests.refused("only the phone")).toBe(true);
    expect(h.open()).toEqual([{ ...req("a"), edit_refused: undefined, edit_draft: undefined }]);
  });

  it("an answer the backend took is not kept: a stray refusal brings nothing back", () => {
    const h = approvals();
    h.requests.show([req("a")]);
    h.requests.answer([{ requirement_id: "a", action: "confirm", choice: "once" }]);
    h.requests.resolved("a");
    expect(h.requests.refused("x")).toBe(false);
    expect(h.open()).toBeNull();
  });

  it("clear forgets the answer", () => {
    const h = approvals();
    h.requests.show([req("a")]);
    h.requests.answer([edit]);
    h.requests.clear();
    expect(h.requests.refused("x")).toBe(false);
  });

  it("answered finds a request open or just answered", () => {
    const h = approvals();
    h.requests.show([req("a", { friendly_name: "Update" }), req("b")]);
    expect(h.requests.answered("b")?.requirement_id).toBe("b");
    h.requests.answer([edit]);
    expect(h.requests.answered("a")?.friendly_name).toBe("Update");
    expect(h.requests.answered("zz")).toBeUndefined();
  });
});
