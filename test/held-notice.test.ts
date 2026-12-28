import { beforeEach, describe, expect, it, vi } from "vitest";

const said = vi.hoisted(() => ({ toast: vi.fn(), clearToasts: vi.fn() }));
vi.mock("../packages/ui/src/toast", () => said);
vi.mock("../web/client", () => ({ embedded: false }));

const { toastHeld } = await import("../web/sign-in-again");
const expired = Object.assign(new Error("Sign in again."), { status: 401 });

describe("a stored change that waits", () => {
  beforeEach(() => {
    dispatchEvent(new Event("focus"));
    vi.clearAllMocks();
  });

  it("offers Sign in once, however often it is refused", () => {
    for (let tries = 0; tries < 5; tries++) toastHeld(expired);
    expect(said.toast).toHaveBeenCalledTimes(1);
    expect(said.toast).toHaveBeenCalledWith("Session expired", "error", {
      scope: "session-held",
      action: expect.objectContaining({ label: "Sign in" }),
    });
  });

  it("goes when the person is back, by whichever way they signed in", () => {
    toastHeld(expired);
    expect(said.clearToasts).not.toHaveBeenCalled();
    dispatchEvent(new Event("focus"));
    expect(said.clearToasts).toHaveBeenCalledWith("session-held");
    toastHeld(expired);
    expect(said.toast).toHaveBeenCalledTimes(2);
  });

  it("says any other reason in its own words", () => {
    toastHeld(new Error("Captains and Alternates only."), undefined, "one");
    expect(said.toast).toHaveBeenCalledWith(
      "Captains and Alternates only.",
      "error",
      "one",
    );
  });
});
