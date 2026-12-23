import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARKER_COOKIE, MARKER_LENGTH } from "../src/core/marker";
import { askAhead } from "./ask-ahead";

/** The query keys asked for when a page at `address` starts. */
function asked(address: string) {
  const client = new QueryClient();
  const prefetch = vi.spyOn(client, "prefetchQuery").mockResolvedValue();
  askAhead(client, new URL(address));
  return prefetch.mock.calls.length;
}

beforeEach(() => {
  vi.stubGlobal("document", {
    cookie: `${MARKER_COOKIE}=${"a".repeat(MARKER_LENGTH)}`,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the first question of a player app", () => {
  it("waits for the session marker", () => {
    vi.stubGlobal("document", { cookie: "" });
    expect(asked("https://stride.sharpen.here/")).toBe(0);
  });

  it("is asked before the page's code arrives", () => {
    expect(asked("https://stride.sharpen.here/")).toBe(2);
    expect(asked("https://rally.sharpen.here/")).toBe(2);
  });

  it("is left to the page everywhere else", () => {
    expect(asked("https://sharpen.here/")).toBe(0);
    expect(asked("https://stride.sharpen.here/?frame_id=1")).toBe(0);
    expect(asked("http://127.0.0.1:8963/apps/player")).toBe(0);
  });
});
