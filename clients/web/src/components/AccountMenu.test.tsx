// @vitest-environment jsdom
/**
 * The account menu at the foot of the sidebar: the chip that says who
 * is signed in, the sign-in action when nobody is, and the menu that
 * opens out of the foot.
 *
 * The signed-in row is a fact, so it stays a chip. Signing in is an
 * action, so it is the button kit's own button. The menu's rows state
 * facts and carry switches, except "Log out", which does something —
 * so that one is the kit's button too.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AccountMenu } from "./AccountMenu";

afterEach(() => cleanup());

function menu(status: unknown, auth: "unknown" | "signed-out" | "signed-in" = "signed-out") {
  const onLogIn = vi.fn();
  const onLogOut = vi.fn();
  render(
    <AccountMenu
      status={status as never}
      auth={auth}
      client={{ rpc: vi.fn(async () => ({})) as never }}
      onLogIn={onLogIn}
      onLogOut={onLogOut}
    />,
  );
  return { onLogIn, onLogOut };
}

describe("the account menu's foot", () => {
  it("is the kit's sign-in button when nobody is signed in", () => {
    menu({ cloud_email: "", cloud_connected: false });
    const button = screen.getByRole("button", { name: "Sign in to igni" });
    expect(button.className).toContain("button--primary");
    expect(button.className).not.toContain("chip");
    expect(document.querySelector(".chip")).toBeNull();
  });

  it("signs in when the foot's button is pressed", () => {
    const { onLogIn } = menu({ cloud_email: "", cloud_connected: false });
    fireEvent.click(screen.getByRole("button", { name: "Sign in to igni" }));
    expect(onLogIn).toHaveBeenCalledOnce();
  });

  it("keeps the signed-in person a chip, because a chip states a fact", () => {
    menu({ cloud_email: "ada@acme.example", cloud_connected: true }, "signed-in");
    const chip = screen.getByRole("button", { name: /ada@acme\.example/ });
    expect(chip.className).toContain("chip");
    expect(chip.className).not.toContain("button--primary");
  });
});

describe("the account menu", () => {
  it("states who is signed in", () => {
    menu({ cloud_email: "ada@acme.example", cloud_org: "Acme" }, "signed-in");
    fireEvent.click(screen.getByRole("button", { name: /ada@acme\.example/ }));
    expect(screen.getByText(/Signed in as/)).toBeTruthy();
    expect(screen.getByText(/Acme/)).toBeTruthy();
  });

  it("makes Log out the kit's button, because it is an action", () => {
    menu({ cloud_email: "ada@acme.example", cloud_connected: true }, "signed-in");
    fireEvent.click(screen.getByRole("button", { name: /ada@acme\.example/ }));
    const out = screen.getByRole("button", { name: "Log out" });
    expect(out.className).toContain("button--secondary");
    expect(out.className).not.toContain("popup-item");
  });

  it("logs out and closes when Log out is pressed", () => {
    const { onLogOut } = menu({ cloud_email: "ada@acme.example", cloud_connected: true }, "signed-in");
    fireEvent.click(screen.getByRole("button", { name: /ada@acme\.example/ }));
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogOut).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
  });
});
