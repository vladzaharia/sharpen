import { describe, expect, it } from "vitest";
import type { Finding } from "../../../../src/team/coaching/topics";
import type { HoneGame } from "../../../../src/team/coaching/view";
import type { HubData } from "../data";
import {
  newestPlayer,
  newScrimmage,
  reviewed,
  shownOn,
  startedWorkout,
  toWorkOn,
} from "./news-model";

const found = (
  key: string,
  hits: number,
  seen: number,
  games: { id: string; at: number; clips: unknown[] }[] = [],
) => ({ key, hits, seen, games }) as unknown as Finding;
const clip = (id: string, at: number) => ({ id, at, clips: [{}] });

describe("the habit that needs work", () => {
  it("is the one that went well least often", () => {
    const best = found("support", 4, 5);
    const least = found("retrieval", 1, 5);
    expect(toWorkOn([best, least])).toBe(least);
  });
  it("is none where every play went well", () => {
    expect(toWorkOn([found("support", 5, 5)])).toBeUndefined();
    expect(toWorkOn()).toBeUndefined();
  });
  it("shows its newest date with a clip", () => {
    const games = [clip("a", 1), { id: "c", at: 3, clips: [] }, clip("b", 2)];
    expect(shownOn(found("support", 1, 2, games))?.id).toBe("b");
  });
});

describe("the player with the newest clip", () => {
  const data = (players: unknown[]) =>
    ({
      evidence: { players },
      practice: { roster: [{ id: "a" }, { id: "b" }] },
    }) as unknown as HubData;
  it("is on the roster and has a clip", () => {
    const older = {
      id: "a",
      findings: [found("support", 1, 2, [clip("x", 1)])],
    };
    const newer = {
      id: "b",
      findings: [found("support", 1, 2, [clip("y", 2)])],
    };
    const left = {
      id: "z",
      findings: [found("support", 1, 2, [clip("y", 9)])],
    };
    expect(newestPlayer(data([older, newer, left]))?.player.id).toBe("b");
    expect(newestPlayer(data([]))).toBeUndefined();
  });
});

describe("the last game", () => {
  const game = { id: "g" } as HoneGame;
  const data = (more: object) => ({ practice: {}, ...more }) as HubData;
  it("is not reviewed only where there is film of it", () => {
    expect(reviewed(data({}), false, game)).toBeUndefined();
    expect(reviewed(data({ replays: [{ game: "g" }] }), false, game)).toBe(
      false,
    );
  });
  it("counts a player's own review and hides another's", () => {
    const own = data({
      practice: { self: { id: "me" } },
      replays: [{ game: "g" }],
      reviews: [{ gameId: "g", personId: "other" }],
    });
    expect(reviewed(own, false, game)).toBe(false);
    expect(reviewed(own, true, game)).toBe(true);
  });
});

describe("a workout left in the middle", () => {
  const data = (active?: object) =>
    ({ practice: { strength: active && { active } } }) as unknown as HubData;
  const about = (active?: object) => startedWorkout(data(active));
  it("says where one stands in it", () => {
    const active = { key: "steady-start", done: 0 };
    expect(about(active)).toBe("Started");
    expect(about({ ...active, done: 1 })).toMatch(/^Set \d+ of \d+$/);
    expect(about({ ...active, paused: 0 })).toBe("Paused");
  });
  it("is nothing without one, and is told also when its plan is unknown", () => {
    expect(about()).toBeUndefined();
    expect(about({ key: "gone", done: 2 })).toBe("Started");
  });
});

describe("the newest own scrimmage", () => {
  const startsAt = Date.UTC(2027, 0, 11, 4) / 1000;
  const skater = { number: 18, shiftStarts: [5], shiftSeconds: [30] };
  const data = {
    scrimmages: {
      sessions: [
        {
          date: "2027-01-10",
          startsAt,
          endsAt: startsAt + 3600,
          goals: [],
          myNumber: 18,
          skaters: [skater],
        },
      ],
    },
  } as unknown as HubData;
  it("stands until a clip is newer", () => {
    expect(newScrimmage(data)?.game).toBe("scrimmage-2027-01-10");
    expect(newScrimmage(data, startsAt - 86_400)).toBeDefined();
    expect(newScrimmage(data, startsAt + 86_400)).toBeUndefined();
  });
  it("never stands beside a clip of the same day", () => {
    expect(newScrimmage(data, startsAt - 900)).toBeUndefined();
  });
});
