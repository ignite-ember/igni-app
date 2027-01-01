import { useEffect, useState } from "react";
import { usePhoneLayout } from "../../mobile";
import type { IgniClient } from "../../protocol/client";
import { WirePayload } from "../../protocol/wirePayload";
import { Button } from "../page/Button";

/**
 * Browser-callback login. Progress streams in as push notifications:
 * `login_status` (text updates) then one `login_result`.
 */
export function LoginPanel({
  client,
  onDone,
  onCancel,
  overWall = false,
}: {
  client: IgniClient;
  onDone: (success: boolean, detail: string) => void;
  /** The person chose Cancel. Not a failure: nothing went wrong, so it
   *  must not be reported as "Login failed" in the conversation. */
  onCancel: () => void;
  /** Drawn over the sign-in wall, which sits above the ordinary overlay
   *  layer: without this the dialog (its fallback URL and its Cancel)
   *  was hidden behind the wall it was opened from. */
  overWall?: boolean;
}) {
  // A phone asks in an alert, as its other questions do.
  const phone = usePhoneLayout();
  const [statusText, setStatusText] = useState("Starting login…");

  /** The sign-in ended: on success, this window's session reads the new credentials back. */
  const finish = async (success: boolean, detail: string): Promise<void> => {
    // The login is igni-wide and writes the credentials for every session,
    // but the window sits on a session of its own: without this it goes on
    // saying nobody is signed in, and the wall stays up over a signed-in chat.
    if (success) await client.rpc("reload_cloud_credentials").catch(() => undefined);
    onDone(success, detail);
  };

  useEffect(() => {
    const off = client.onEvent((m) => {
      if (m.type !== "push_notification") return;
      const p = new WirePayload(m.payload);
      if (m.channel === "login_status") {
        setStatusText(p.text("text"));
      } else if (m.channel === "login_result") {
        void finish(p.flag("success"), p.text("result"));
      }
    });
    client.calls.login().catch((e) => onDone(false, String(e)));
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={phone ? "update-prompt-backdrop" : overWall ? "overlay overlay--over-wall" : "overlay"}>
      <div className={phone ? "update-prompt" : "dialog"} role="dialog" aria-modal="true" aria-label="Sign in to your igni server">
        <div className={phone ? "update-prompt-title" : "dialog-title"}>Sign in to your igni server</div>
        <div className={phone ? "update-prompt-body" : "dialog-sub"} style={{ whiteSpace: "pre-wrap" }}>
          {statusText}
        </div>
        <div className={phone ? "update-prompt-actions" : "dialog-actions"}>
          <Button
            onClick={() => {
              client.cancelLogin();
              onCancel();
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
