import { describe, expect, it, vi } from "vitest";
import { onSignalBack } from "./online";

describe("what the signal cut off", () => {
  it("is asked for again when the signal returns, until it is gone", () => {
    const browser = new EventTarget();
    const retry = vi.fn();
    const stop = onSignalBack(retry, browser);
    browser.dispatchEvent(new Event("offline"));
    expect(retry).not.toHaveBeenCalled();
    browser.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(1);
    stop();
    browser.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
