// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

import type { PageRoute } from "../chat/pageStack";
import { useDockedExtension } from "./dock";

afterEach(cleanup);

/** DocChain's page is an extension's; Plugins is igni's own. */
const ownerOf = (kind: string) => (kind === "igni.artifacts.home" ? "igni.artifacts" : "igni");
const docchain: PageRoute = { kind: "igni.artifacts.home", label: "Artifacts", params: { screens: '[{"kind":"graph"}]' } };
const plugins: PageRoute = { kind: "plugins", label: "Plugins" };

function dock(initial: PageRoute[] = []) {
  return renderHook(({ pages }) => useDockedExtension({ pages, ownerOf }), { initialProps: { pages: initial } });
}

describe("useDockedExtension", () => {
  it("docks an extension while its page shows, by the phone's name for it, with where it was", () => {
    const hook = dock([docchain]);
    expect(hook.result.current!.showing).toBe(true);
    expect(hook.result.current!.docked).toEqual({ kind: docchain.kind, label: "DocChain", route: [docchain] });
  });

  it("keeps it docked when the person switches to the chat", () => {
    const hook = dock([docchain]);
    act(() => hook.result.current!.keep());
    hook.rerender({ pages: [] });
    expect(hook.result.current!.showing).toBe(false);
    expect(hook.result.current!.docked?.route).toEqual([docchain]);
  });

  it("lets it go when the person goes back out of it", () => {
    const hook = dock([docchain]);
    hook.rerender({ pages: [] });
    expect(hook.result.current!.docked).toBeNull();
  });

  it("keeps it docked under another of igni's pages, and never docks igni's own", () => {
    const hook = dock([plugins]);
    expect(hook.result.current!.docked).toBeNull();
    hook.rerender({ pages: [docchain] });
    hook.rerender({ pages: [plugins] });
    expect(hook.result.current!.docked?.kind).toBe(docchain.kind);
  });
});
