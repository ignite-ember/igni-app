// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ClientTelemetry } from "./clientTelemetry";
import { useClientTelemetry } from "./useClientTelemetry";

function telemetry(): ClientTelemetry {
  return new ClientTelemetry({ "service.name": "igni-app" }, vi.fn(async () => ({})), {
    timers: { setInterval: () => 1, clearInterval: () => undefined },
  });
}

describe("useClientTelemetry", () => {
  it("follows the backend's status, and stops with the window", () => {
    const t = telemetry();
    const { rerender, unmount } = renderHook(({ s }) => useClientTelemetry(t, s), {
      initialProps: { s: undefined as { enabled: boolean } | null | undefined },
    });
    expect(t.enabled).toBe(false);

    rerender({ s: { enabled: true } });
    expect(t.enabled).toBe(true);
    rerender({ s: null });
    expect(t.enabled).toBe(false);
    rerender({ s: { enabled: true } });

    unmount();
    expect(t.enabled).toBe(false);
  });
});
