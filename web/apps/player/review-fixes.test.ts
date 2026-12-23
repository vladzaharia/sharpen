import { describe, expect, it, vi } from "vitest";
import { withSaid } from "./answers";
import { endedFor, passing, withDuties } from "./calendar-look";
import { dropOut } from "./drop-out";

const ask = { askId: "a", until: 100, closesAt: 200 };

describe("a sub invite that runs out", () => {
  it("does not end while the answer is on its way", () => {
    expect(passing(200, ask, { busy: true })).toEqual({
      read: false,
      end: false,
    });
  });
  it("never ends once the answer was accepted", () => {
    expect(passing(200, ask, { busy: false, won: "a" }).end).toBe(false);
  });
  it("reads again when a turn ends and ends when the invite closes", () => {
    expect(passing(100, ask, { busy: false })).toEqual({
      read: true,
      end: false,
    });
    expect(passing(200, ask, { busy: false, won: "b" }).end).toBe(true);
  });
  it("belongs to the ask that ended", () => {
    const ended = { askId: "a", how: "taken" as const };
    expect(endedFor(ended, "a")).toBe("taken");
    expect(endedFor(ended, undefined)).toBe("taken");
    expect(endedFor(ended, "b")).toBeNull();
    expect(endedFor(null, "a")).toBeNull();
  });
});

describe("the facts of my game", () => {
  const place = ["rink", "room", "arrive", "jersey", "here", "spot"];
  it("shows a duty before who is in, however full the list", () => {
    expect(withDuties(place, ["beer"], ["who"])).toEqual([...place, "beer"]);
    expect(withDuties(["rink"], ["beer"], ["who"])).toEqual([
      "rink",
      "beer",
      "who",
    ]);
  });
  it("keeps six without a duty", () => {
    expect(withDuties(place, [], ["who"])).toEqual(place);
  });
});

describe("dropping out of the other game", () => {
  const said = (outcome: object) =>
    vi.fn().mockResolvedValue({ notify: vi.fn(), ...outcome });
  it("sends first and asks only when the server does", async () => {
    const write = said({ ok: false, kind: "confirm" });
    expect(await dropOut(write, { id: "g", name: "Wolves" })).toBe("confirm");
    expect(write).toHaveBeenCalledWith("out-other", "answer", {
      gameId: "g",
      status: "out",
      confirmed: undefined,
    });
  });
  it("says so once it is done", async () => {
    const notify = vi.fn();
    const write = said({ ok: true, notify });
    await dropOut(write, { id: "g", name: "Wolves" }, true);
    expect(write.mock.calls[0]?.[2]).toMatchObject({ confirmed: true });
    expect(notify).toHaveBeenCalledWith("Out of Wolves.");
  });
});

describe("what the bar and Next count", () => {
  const read = {
    hero: null,
    stream: [
      {
        kind: "unanswered",
        actBy: null,
        startsAt: 10,
        game: { id: "g", startsAt: 10, mine: null, reconfirm: false },
      },
    ],
    sharpening: [],
  } as unknown as Parameters<typeof withSaid>[0];
  it("counts an answer that still waits to send", () => {
    const op = {
      id: "1",
      payload: { action: "answer", gameId: "g", status: "in" },
    } as unknown as Parameters<typeof withSaid>[1][number];
    expect(withSaid(read, [])).toBe(read);
    expect(withSaid(read, [op]).stream[0]?.kind).toBe("game");
  });
});
