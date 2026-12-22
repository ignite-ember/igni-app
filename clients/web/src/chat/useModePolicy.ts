/**
 * The mode chip's view of the session's policy: the modes it may switch
 * to and what locks the rest (``get_permission_mode``), read again
 * whenever the mode moves, and why the last pick was refused, until the
 * next pick or the mode moving clears it.
 */

import { useCallback, useEffect, useState } from "react";

import type { PermissionMode } from "../components/composer/permissionModes";
import type { PermissionModeState } from "../protocol/permissionModeState";
import type { RunSettingsSwitcher } from "./runSettingsSwitcher";

export interface ModePolicy {
  /** The session's state as the backend last said; ``null`` from one that
   *  cannot say, and then every mode is offered as before. */
  state: PermissionModeState | null;
  /** Why the last pick was refused; empty when it was not. */
  refusal: string;
  pick: (mode: PermissionMode) => void;
}

export function useModePolicy(
  switcher: Pick<RunSettingsSwitcher, "readMode" | "pickMode">,
  current: string | undefined,
): ModePolicy {
  const [state, setState] = useState<PermissionModeState | null>(null);
  const [refusal, setRefusal] = useState("");

  useEffect(() => {
    let alive = true;
    void switcher.readMode().then((next) => {
      if (alive) setState(next);
    });
    setRefusal("");
    return () => {
      alive = false;
    };
  }, [switcher, current]);

  const pick = useCallback(
    (mode: PermissionMode) => {
      setRefusal("");
      void switcher.pickMode(current, mode).then((outcome) => {
        if (outcome.kind === "set") setState(outcome.state);
        else if (outcome.kind === "refused") setRefusal(outcome.reason);
      });
    },
    [switcher, current],
  );

  return { state, refusal, pick };
}
