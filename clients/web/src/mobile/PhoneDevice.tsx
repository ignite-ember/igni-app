/**
 * Settings' Approvals section (APP-5): whether this phone can sign
 * approvals, and Set Up Again where igni server removed it or its keys
 * stopped working (`device.ts`).
 */
import type { ReactNode } from "react";

import { IosList, IosRow } from "./Ios";
import { deviceWords, setUpAgain, useDevice } from "./device";

export function DeviceSettings(): ReactNode {
  const phase = useDevice();
  if (phase.kind === "off" || phase.kind === "unoffered") return null;
  const { detail, footer } = deviceWords(phase);
  const again = phase.kind === "removed" ? "Set Up Again" : phase.kind === "problem" ? "Try Again" : "";
  return (
    <IosList header="Approvals" footer={footer || undefined}>
      <IosRow title="This Phone" detail={detail} />
      {again && (
        <button type="button" className="ios-row phone-settings-action" onClick={() => void setUpAgain()}>
          {again}
        </button>
      )}
    </IosList>
  );
}
