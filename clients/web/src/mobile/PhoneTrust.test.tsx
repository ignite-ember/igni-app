// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { PhoneTrustBody } from "./PhoneTrust";

afterEach(cleanup);

const pieces = (code: Element) => [...code.children].map((c) => c.textContent);

it("names the folder, and breaks its path and remote only after a slash", () => {
  const { container } = render(
    <PhoneTrustBody status={{ path: "/Users/ada/my-work/payments-api", remote: "github.com/acme/payments-api" }} />,
  );
  expect(container.querySelector("strong")?.textContent).toBe("payments-api");
  const [path, remote] = container.querySelectorAll("code");
  expect(path.textContent).toBe("/Users/ada/my-work/payments-api");
  expect(pieces(path)).toEqual(["/", "Users/", "ada/", "my-work/", "payments-api"]);
  expect(pieces(remote)).toEqual(["github.com/", "acme/", "payments-api"]);
});

it("shows no remote for a folder without one", () => {
  const { container } = render(<PhoneTrustBody status={{ path: "/work/app", remote: null }} />);
  expect(container.querySelectorAll("code")).toHaveLength(1);
  expect(screen.queryByText("none")).toBeNull();
});
