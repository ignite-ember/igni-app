import { describe, expect, it } from "vitest";

import { NotificationCategories } from "./categories";
import { CLOUD_SIGN_IN_PAGE } from "./notificationActions";
import { actionWorld } from "./testing";

/** igni server's notice that a person's scheduled tasks wait for their cloud sign-in. */
const notice = (read = false) => ({
  kind: "cloud_sign_in",
  read,
  target: { page: CLOUD_SIGN_IN_PAGE, params: { org_id: "acme" } },
});

describe("the notice that scheduled tasks wait for the cloud sign-in", () => {
  it("needs you, with a button that signs the cloud in, while it is unread in the desktop app", () => {
    const { actions, followed } = actionWorld({ signsInCloud: true });
    const row = notice();

    const action = actions.forFloor(row);

    expect(action?.label).toBe("Sign in to your cloud igni");
    expect(NotificationCategories.forFloor(row, action).label).toBe("Needs you");
    action?.run();
    expect(followed).toEqual([{ to: "cloud_sign_in" }]);
  });

  it("has no button once read: igni server marks it read when the VM is signed in", () => {
    const { actions } = actionWorld({ signsInCloud: true });
    const row = notice(true);

    const action = actions.forFloor(row);

    expect(action).toBeNull();
    expect(NotificationCategories.forFloor(row, action).key).not.toBe("approval");
  });

  it("has no button where nothing can sign the cloud in", () => {
    const { actions } = actionWorld({ signsInCloud: false });

    expect(actions.forFloor(notice())).toBeNull();
  });

  it("is no page of an extension, installed or not", () => {
    const { actions } = actionWorld({ signsInCloud: false, pages: { [CLOUD_SIGN_IN_PAGE]: "Sign in" } });

    expect(actions.forFloor(notice())).toBeNull();
  });
});
