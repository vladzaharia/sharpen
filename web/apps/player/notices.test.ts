import { describe, expect, it } from "vitest";
import type { PlayerGameRow, PlayerHome } from "../../../src/player/views";
import { strideFacts, strideNotices } from "./notices";

// Thursday, December 10, 2026, noon in Los Angeles.
const now = Date.UTC(2026, 11, 10, 20) / 1000;
const hour = 3600;
const day = 24 * hour;

const game = (id: string, more: Partial<PlayerGameRow> = {}) =>
  ({
    id,
    teamName: "Ice Owls",
    opponent: "Wolves",
    startsAt: now + 4 * hour,
    timeZone: "America/Los_Angeles",
    status: "scheduled",
    mine: { status: "in" },
    duties: [],
    ...more,
  }) as unknown as PlayerGameRow;
const note = (id: string, more = {}) => ({
  id,
  gameId: "hero",
  text: `Text of ${id}`,
  audience: "team",
  by: "Kim",
  createdAt: now - hour,
  updatedAt: now - hour,
  version: 1,
  ...more,
});
const home = (hero: object | null, stream: object[] = [], lastGame = null) =>
  ({
    hero: hero && { stage: "before", announcements: [], ...hero },
    stream,
    lastGame,
  }) as unknown as PlayerHome;

describe("Stride's notices", () => {
  it("names the games that wait first, then what the captains wrote", () => {
    const list = strideNotices(
      home({ game: game("hero"), announcements: [note("a")] }, [
        {
          kind: "ask",
          ask: { game: game("sub", { startsAt: now + 3 * day }) },
        },
        {
          kind: "unanswered",
          game: game("open", { startsAt: now + 5 * day, mine: undefined }),
        },
      ]),
      [],
      now,
    );
    expect(list.map(({ text, when }) => [text, when])).toEqual([
      ["Can you sub Sunday?", "Wolves, 12:00\u00a0PM"],
      ["In for Tuesday?", "Wolves, 12:00\u00a0PM"],
      ["Text of a", "Kim, 11:00\u00a0AM"],
    ]);
    expect(list.map(({ note }) => !!note)).toEqual([false, false, true]);
  });

  it("keeps a game once, and leaves out one that has begun", () => {
    const twice = game("twice", { startsAt: now + day });
    const list = strideNotices(
      home(null, [
        { kind: "unanswered", game: twice },
        { kind: "time-changed", game: twice },
        { kind: "unanswered", game: game("past", { startsAt: now - 1 }) },
      ]),
      [],
      now,
    );
    expect(list.map(({ id }) => id)).toEqual(["game twice"]);
  });

  it("leaves out what was put away until it is written anew", () => {
    const read = (version: number) =>
      home({ game: game("hero"), announcements: [note("a", { version })] });
    const put = [{ id: "a", version: 1 }];
    expect(strideNotices(read(1), put, now)).toEqual([]);
    expect(strideNotices(read(2), put, now)).toHaveLength(1);
  });

  it("keeps a private or an empty announcement out", () => {
    const read = home({
      game: game("hero"),
      announcements: [
        note("a", { audience: "captains" }),
        note("b", { text: " " }),
      ],
    });
    expect(strideNotices(read, [], now)).toEqual([]);
  });
});

describe("the directory's facts", () => {
  it("counts a week and says the last score and the next duty", () => {
    const read = {
      ...home({ game: game("hero", { duties: ["beer"] }) }, [
        { kind: "unanswered", game: game("b", { startsAt: now + 2 * day }) },
        { kind: "unanswered", game: game("c", { startsAt: now + 9 * day }) },
      ]),
      lastGame: game("last", {
        result: { score: "Won 4–2" },
      } as unknown as Partial<PlayerGameRow>),
    };
    expect(strideFacts(read, now)).toEqual({
      week: "2 this week",
      result: "Won 4–2",
      duty: "Beer today",
    });
  });

  it("has none where there is nothing to say", () => {
    expect(strideFacts(home(null), now)).toEqual({});
  });
});
