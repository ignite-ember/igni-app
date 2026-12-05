/**
 * The window's telemetry follows what the backend says in its status:
 * on while the organisation collects telemetry, off otherwise, and off
 * for good when the window goes.
 */

import { useEffect } from "react";

import type { ClientTelemetry, TelemetrySettings } from "./clientTelemetry";

export function useClientTelemetry(
  telemetry: ClientTelemetry,
  settings: TelemetrySettings | null | undefined,
): void {
  const enabled = settings?.enabled === true;
  useEffect(() => {
    telemetry.configure({ enabled });
  }, [telemetry, enabled]);
  useEffect(() => () => telemetry.dispose(), [telemetry]);
}
