import { describe, expect, it, vi } from "vitest";
import { chosenInPlace, ownEntries } from "./navigation";
import { restoreOrigin } from "./return";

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

describe("the place on a page", () => {
  const origin = { top: 400, focus: "Choose" };
  const date = { page: "date" as const, game: "g1" };

  it("is not restored again by a choice made in place", () => {
    const from = { visit: date, origin };
    const next = { ...date, detail: "support" };
    // The same object, so the effect that restores it does not run.
    expect(chosenInPlace(from, date, next, "replace").origin).toBe(origin);
    expect(chosenInPlace(from, date, next, "tab").origin).toBeUndefined();
    expect(
      chosenInPlace(from, date, { page: "players" }, "replace").origin,
    ).toBeUndefined();
  });

  it("is the film list when the address asks for it", () => {
    const list = { scrollIntoView: vi.fn() };
    const page = {
      closest: () => null,
      focus: vi.fn(),
      querySelector: () => list,
    } as unknown as HTMLElement;
    restoreOrigin(page, undefined, ".hone-reviews__film");
    expect(list.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    list.scrollIntoView.mockClear();
    restoreOrigin(page, { top: 200 }, ".hone-reviews__film");
    expect(list.scrollIntoView).not.toHaveBeenCalled();
  });
});
