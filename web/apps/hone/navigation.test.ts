import { describe, expect, it } from "vitest";
import { ownEntries } from "./navigation";

describe("workspace history", () => {
  it("is emptied when somebody else signs in, and only then", () => {
    const held = { who: "p-a", entries: new Map() };
    const open = { visit: { page: "plan" as const }, inner: {} };
    held.entries.set("k", open);
    expect(ownEntries(held, "p-a").get("k")).toBe(open);
    // Their answer arrives before their profile does.
    expect(ownEntries(held, "p-b").size).toBe(0);
    expect(ownEntries(held, "p-a").size).toBe(0);
  });
});
