import { describe, expect, it } from "vitest";
import type {
  Hero,
  PlayerGameRow,
  PlayerHome,
  PlayerMe,
  StreamItem,
} from "../../../src/player/views";
import { nextJobs } from "../../../src/shell/jobs";
import {
  comingUp,
  type JobsRead,
  type Kept,
  type StrideJob,
  strideJobs,
  trainingTeam,
  withHeld,
} from "./jobs";

const NOW = 1_000_000;
const HOUR = 3600;
const answer = { status: "in", version: 1 } as PlayerGameRow["mine"];
const game = (id: string, more: Partial<PlayerGameRow> = {}) =>
  ({
    id,
    state: "scheduled",
    startsAt: NOW + 48 * HOUR,
    endsAt: NOW + 49 * HOUR,
    mine: answer,
    reconfirm: false,
    waitlist: null,
    clashWith: null,
    ...more,
  }) as PlayerGameRow;
const hero = (stage: Hero["stage"], more: Partial<PlayerGameRow> = {}) =>
  ({
    stage,
    until: null,
    game: game("tonight", { startsAt: NOW + 3 * HOUR, ...more }),
  }) as Hero;
const row = (
  kind: "unanswered" | "time-changed" | "game",
  one: PlayerGameRow,
) => ({ kind, actBy: null, startsAt: one.startsAt, game: one }) as StreamItem;
const ask = {
  kind: "ask",
  actBy: NOW + HOUR,
  ask: { askId: "a", until: NOW + HOUR, closesAt: NOW + 2 * HOUR },
} as StreamItem;
const offer = { sessionId: "s", expiresAt: NOW + HOUR } as never;

const kinds = (read: Partial<JobsRead>, kept: Kept = {}, put = {}) =>
  (
    nextJobs(
      strideJobs(
        { hero: null, stream: [], sharpening: [], ...read },
        kept,
        NOW,
      ),
      put,
      NOW * 1000,
    ) as StrideJob[]
  ).map(({ kind }) => kind);

describe("what comes up in Next", () => {
  it("puts tonight first, then the request, the replies and the offer", () => {
    const read = {
      hero: hero("day"),
      stream: [
        row("time-changed", game("moved", { reconfirm: true })),
        row("unanswered", game("open", { mine: null })),
        ask,
      ],
      sharpening: [offer],
    };
    expect(kinds(read)).toEqual(["game", "game", "sub", "moved", "offer"]);
    expect(strideJobs(read, {}, NOW)[0]).toMatchObject({
      id: "game-tonight",
      pinned: true,
    });
  });

  it("asks nothing about a game that is answered and not today", () => {
    expect(kinds({ hero: hero("week") })).toEqual([]);
    expect(kinds({ hero: hero("far", { mine: null }) })).toEqual(["game"]);
    expect(kinds({ stream: [row("game", game("later"))] })).toEqual([]);
  });

  it("keeps a game that the person plays as a sub", () => {
    const guest = {
      state: "accepted",
      askId: "ask-1",
      seat: "skater",
      position: "D",
    } as const;
    expect(kinds({ stream: [row("game", game("sub", { guest }))] })).toEqual([
      "game",
    ]);
  });

  it.each([
    ["moved", hero("day", { reconfirm: true })],
    ["waitlist", hero("day", { waitlist: { place: 2, seat: "skater" } })],
    ["live", hero("started")],
    ["live", hero("day", { startsAt: NOW })],
    ["final", hero("final", { state: "final" })],
    [
      "final",
      hero("started", {
        kind: "practice",
        state: "started",
        startsAt: NOW - HOUR,
        endsAt: NOW,
      }),
    ],
  ])("shows the moment %s under the same id", (kind, today) => {
    expect(
      strideJobs({ hero: today, stream: [], sharpening: [] }, {}, NOW),
    ).toMatchObject([{ kind, id: "game-tonight" }]);
  });

  it("says nothing of a game that was called off", () => {
    expect(kinds({ hero: hero("day", { state: "postponed" }) })).toEqual([]);
  });

  it("makes one job of two games that name each other, and lets go of tonight", () => {
    const early = game("early", {
      startsAt: NOW + HOUR,
      clashWith: {
        id: "tonight",
        name: "T",
        startsAt: NOW + 3 * HOUR,
        out: "",
      },
    });
    const read = {
      hero: hero("day", {
        clashWith: { id: "early", name: "E", startsAt: NOW + HOUR, out: "" },
      }),
      stream: [row("game", early)],
    };
    const jobs = strideJobs({ sharpening: [], ...read }, {}, NOW);
    expect(jobs).toMatchObject([
      { kind: "clash", id: "clash-early-tonight" },
      { kind: "game", pinned: undefined },
    ]);
    expect(
      jobs[0]?.kind === "clash" && jobs[0].pair.map((one) => one?.id),
    ).toEqual(["early", "tonight"]);
    expect(kinds(read, {}, { "clash-early-tonight": 1 })).toEqual([
      "game",
      "clash",
    ]);
  });

  it("keeps what ended until it is put away, once", () => {
    const kept = {
      "sub-a": { kind: "sub", id: "sub-a", place: "next", rank: 50 },
    } as unknown as Kept;
    expect(kinds({ stream: [ask] }, kept)).toEqual(["sub"]);
    expect(kinds({}, kept)).toEqual(["sub"]);
  });

  it("asks about an event that is not part of tonight, until it is over", () => {
    const event = (id: string, more = {}) =>
      ({
        kind: "event",
        startsAt: NOW + HOUR,
        event: {
          id,
          canAnswer: true,
          myAnswer: null,
          endsAt: NOW + 2 * HOUR,
          ...more,
        },
      }) as StreamItem;
    const today = { ...hero("day"), events: [{ id: "wings" }] } as Hero;
    expect(
      kinds({
        hero: today,
        stream: [
          event("wings"),
          event("photo"),
          event("answered", { myAnswer: "in" }),
          event("gone", { endsAt: NOW }),
        ],
      }),
    ).toEqual(["game", "event"]);
  });

  it("calls it a clash only when both games are answered In", () => {
    const other = (id: string) => ({ id, name: id, startsAt: NOW, out: "" });
    const answered = (status?: string) =>
      (status ? { status, version: 1 } : null) as PlayerGameRow["mine"];
    // The server names the other game while this one is not Out, if the other is In.
    const read = (near: string | undefined, far = "in") => ({
      hero: hero("day", { mine: answered(far) }),
      stream: [
        row(
          near ? "game" : "unanswered",
          game("near", {
            startsAt: NOW + 4 * HOUR,
            mine: answered(near),
            clashWith: { ...other("tonight"), startsAt: NOW + 3 * HOUR },
          }),
        ),
      ],
    });
    // B unanswered: its own question, and tonight keeps its place.
    expect(kinds(read(undefined))).toEqual(["game", "game"]);
    expect(
      strideJobs({ ...read(undefined), sharpening: [] }, {}, NOW)[0],
    ).toMatchObject({ id: "game-tonight", pinned: true });
    expect(kinds(read("maybe"))).toEqual(["game"]);
    // An Out that still waits for a signal shows on the row.
    expect(kinds(read("out"))).toEqual(["game"]);
    expect(kinds(read("in"))).toEqual(["clash", "game"]);
    // A yes on a full game is a place on the waitlist, so nothing clashes.
    const waiting = read("in");
    waiting.hero.game = {
      ...waiting.hero.game,
      waitlist: { place: 2, seat: "skater" },
    } as PlayerGameRow;
    expect(kinds(waiting)).not.toContain("clash");
  });
});

it("lists what is ahead and asks for nothing", () => {
  const read = {
    hero: hero("week"),
    stream: [
      row("unanswered", game("open", { mine: null })),
      row("game", game("later", { startsAt: NOW + 72 * HOUR })),
    ],
    sharpening: [],
  };
  expect(comingUp(read, NOW).map(({ id }) => id)).toEqual([
    "game-tonight",
    "game-later",
  ]);
});

describe("whose training closes the stack", () => {
  const club = (id: string, hone?: "plus" | "training") => ({ id, hone });
  const me = (more: object = {}) =>
    ({
      registered: true,
      personId: "self",
      teams: [club("a", "plus"), club("b", "training"), club("c")],
      ...more,
    }) as unknown as PlayerMe;
  const here = (...ids: string[]) =>
    ids.map((id) => ({ id })) as unknown as PlayerHome["teams"];
  const all = here("a", "b", "c");
  it("is the chosen team, else the one of the next game, else the first", () => {
    expect(trainingTeam(me(), all, ["b", "a"])?.id).toBe("b");
    expect(trainingTeam(me(), all, [undefined, "a"])?.id).toBe("a");
    expect(trainingTeam(me(), here("a"), [undefined])?.id).toBe("a");
    expect(trainingTeam(me(), all, [undefined])?.id).toBe("a");
  });
  it.each([
    ["not registered", me({ registered: false }), all],
    ["unknown to the club", me({ personId: null }), all],
    ["of another server", me(), here("z")],
    ["without training", me({ teams: [club("c")] }), all],
    ["not read yet", undefined, all],
  ])("reads nothing for somebody %s", (_, who, teams) => {
    expect(trainingTeam(who, teams, ["a"])).toBeUndefined();
  });
});

it("keeps an offer that ends while it stands open", () => {
  const held = {
    kind: "offer",
    id: "offer-s",
    place: "next",
    rank: 0,
    offer: { sessionId: "s", expiresAt: NOW },
  } as never;
  expect(kinds({}, withHeld({}, held, NOW - 1))).toEqual([]);
  expect(kinds({}, withHeld({}, held, NOW))).toEqual(["offer"]);
});
