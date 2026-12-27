import { describe, expect, it } from "vitest";
import { nextJobs } from "../../../src/shell/jobs";
import {
  afterNudge,
  type DayGame,
  type DayRead,
  goalieMissing,
  inGoal,
  nudgeAim,
  rallyJobs,
  skatersIn,
  type Upcoming,
} from "./jobs";

const START = 1_800_000_000;
const seat = (slot: string, personId: string | null) => ({ slot, personId });
const person = (id: string, name: string) => ({ id, name, number: "9" });

const game = (over: Partial<Record<keyof DayGame, unknown>> = {}) =>
  ({
    id: "g1",
    teamId: "t1",
    startsAt: START,
    endsAt: START + 4500,
    lineupEnabled: true,
    roster: {
      state: "published",
      slots: [
        seat("G1", "gil"),
        seat("L1C", "you"),
        seat("L1W1", "sam"),
        seat("P1L", "nik"),
      ],
      published: { slots: [] },
    },
    people: [
      person("gil", "Gil"),
      person("pat", "Pat"),
      person("moe", "Moe"),
      person("dee", "Dee"),
    ],
    answers: [],
    alerts: [],
    watch: [],
    eligibility: null,
    wrapUp: true,
    standing: {
      in: 10,
      skaters: 9,
      skatersOf: 9,
      goalie: null,
      noReply: 0,
      lineup: "published",
      hasGoalie: true,
      nudge: { count: 0, people: [] },
      duties: 0,
    },
    ...over,
  }) as unknown as DayGame;

const emptyNet = {
  roster: {
    state: "published",
    slots: [seat("G1", null), seat("L1C", "you")],
    published: { slots: [] },
  },
};
const asked = (...names: string[]) => ({
  in: 10,
  skaters: 9,
  skatersOf: 9,
  goalie: null,
  noReply: names.length,
  lineup: "published",
  hasGoalie: true,
  nudge: {
    count: names.length,
    people: names.map((name) => person(name, name)),
  },
  duties: 0,
});
const sub = (personId: string, kind: string) => ({
  personId,
  status: "in",
  sub: { kind },
});

const read = (over: Partial<DayRead> = {}): DayRead => ({
  now: START - 38 * 60,
  step: "lineup",
  today: game(),
  upcoming: [],
  played: [],
  minDressed: 7,
  duties: [],
  cues: null,
  roll: { here: 0, total: 11, missing: 11 },
  replied: new Set(),
  ...over,
});
const ids = (over: Partial<DayRead>) =>
  nextJobs(rallyJobs(read(over)), {}, (START - 38 * 60) * 1000).map(
    ({ id }) => id,
  );

describe("what a Captain does next", () => {
  it("puts the empty net above everything else", () => {
    expect(
      ids({
        today: game({
          ...emptyNet,
          standing: asked("pat"),
          watch: [{ name: "Rae", games: 10, goals: 9, assists: 4 }],
        }),
        step: "roll",
        duties: [
          {
            duty: "beer",
            holder: "sam",
            mayEdit: true,
            pending: false,
            skipped: false,
          },
          {
            duty: "water",
            holder: null,
            mayEdit: true,
            pending: false,
            skipped: false,
          },
        ],
        upcoming: [{ id: "g2", startsAt: START + 604_800 } as Upcoming],
      }),
    ).toEqual([
      "goalie:g1",
      "reply:g1",
      "duty:g1:water",
      "watch:g1",
      "roll:g1",
    ]);
  });

  it("comes to the next game once this one asks for nothing", () => {
    const upcoming = [{ id: "g2", startsAt: START + 604_800 } as Upcoming];
    expect(ids({ today: null, upcoming })).toEqual(["week:g2"]);
    expect(ids({ today: game({}), upcoming }).at(-1)).toBe("week:g2");
  });

  it("asks for the lineup once a goalie said yes", () => {
    const today = game({ ...emptyNet, answers: [sub("dee", "goalie")] });
    expect(goalieMissing(today)).toBe(false);
    expect(ids({ today })).toEqual(["accepted:g1:dee", "ready:g1"]);
  });

  it("reads the goalie from the replies where there is no lineup", () => {
    const off = { lineupEnabled: false, roster: null };
    expect(goalieMissing(game({ ...off, fallbackGoalies: [] }))).toBe(true);
    expect(goalieMissing(game({ ...off, fallbackGoalies: ["gil"] }))).toBe(
      false,
    );
  });

  it("says late outs with the goalie, or on their own", () => {
    const alerts = [
      { kind: "late-out", personId: "moe", slot: "L1W2" },
      { kind: "late-out", personId: "dee", slot: "P1R" },
    ];
    const [first, ...others] = rallyJobs(
      read({ today: game({ ...emptyNet, alerts }) }),
    );
    expect(first).toMatchObject({
      kind: "goalie",
      trouble: { out: ["Moe", "Dee"], short: null },
    });
    expect(others.some(({ kind }) => kind === "trouble")).toBe(false);
    expect(ids({ today: game({ alerts }) })[0]).toBe("trouble:g1");
  });

  it("counts who is short from the rulebook, else from the team", () => {
    const short = (over: object) =>
      rallyJobs(read({ today: game(over) })).find(
        ({ kind }) => kind === "trouble",
      );
    expect(
      short({ eligibility: { belowStart: { count: 5, minimum: 7 } } }),
    ).toMatchObject({ trouble: { short: { count: 5, minimum: 7 } } });
    expect(
      short({
        alerts: [{ kind: "below-min" }],
        standing: { ...asked(), in: 4 },
      }),
    ).toMatchObject({ trouble: { short: { count: 4, minimum: 7 } } });
    expect(short({})).toBeUndefined();
  });

  it("gives way as soon as an answer is marked", () => {
    const today = game({ standing: asked("pat") });
    expect(ids({ today })[0]).toBe("reply:g1");
    expect(ids({ today, replied: new Set(["pat"]) })).toEqual(["ready:g1"]);
  });

  it("offers no duty that somebody has or that the person may not give", () => {
    const duty = {
      duty: "water",
      holder: null,
      mayEdit: true,
      pending: false,
      skipped: false,
    };
    expect(ids({ duties: [{ ...duty, mayEdit: false }] })).toEqual([
      "ready:g1",
    ]);
    expect(ids({ duties: [{ ...duty, skipped: true }] })).toEqual(["ready:g1"]);
    expect(
      ids({ duties: [{ ...duty, holder: "sam", pending: true }] }),
    ).toEqual(["ready:g1"]);
  });

  it("gives the bench its cues in place of the player to watch", () => {
    const today = game({
      watch: [{ name: "Rae", games: 10, goals: 9, assists: 4 }],
    });
    const cue = {
      key: "scout4" as const,
      hits: 3,
      seen: 5,
      unclear: 0,
      games: [],
    };
    expect(ids({ today, cues: [cue] })).toEqual(["brief:g1", "ready:g1"]);
    expect(ids({ today, cues: [] })).toEqual(["watch:g1", "ready:g1"]);
    // While they are read neither shows, so none takes the place of the other.
    expect(ids({ today, cues: undefined })).toEqual(["ready:g1"]);
  });

  it("is ready when everybody is marked", () => {
    const roll = { here: 11, total: 11, missing: 0 };
    expect(ids({ step: "roll" })).toEqual(["roll:g1"]);
    expect(ids({ step: "roll", roll })).toEqual(["ready:g1"]);
  });

  it("puts the score before the roll call once the puck has dropped", () => {
    expect(
      ids({
        now: START + 60,
        step: "roll",
        today: game({ ...emptyNet, standing: asked("pat") }),
      }),
    ).toEqual(["ready:g1", "roll:g1"]);
  });

  it("tells the score as soon as there is one", () => {
    const upcoming = [{ id: "g2", startsAt: START + 604_800 } as Upcoming];
    const scored = { now: START + 60, step: "roll" as const, scored: true };
    expect(ids({ ...scored, upcoming })).toEqual(["wrap:g1"]);
    // Wrapped up, it stays the game of today and the next one follows.
    expect(
      ids({ ...scored, upcoming, today: game({ wrapUp: false }) }),
    ).toEqual(["wrap:g1", "week:g2"]);
  });

  it("stays ready after the puck drops until the game ends", () => {
    for (const roll of [
      { here: 11, total: 11, missing: 0 },
      { here: 0, total: 0, missing: 0 },
    ]) {
      const [first] = rallyJobs(
        read({
          now: START + 60,
          step: "roll",
          roll,
          today: game(emptyNet),
          upcoming: [{ id: "g2", startsAt: START + 604_800 } as Upcoming],
        }),
      );
      expect(first).toMatchObject({ kind: "ready", id: "ready:g1" });
      expect(first?.until).toBeUndefined();
    }
  });

  // The server leaves today's game out of `played` and says on `today` whether it still waits.
  it("closes a game until its wrap-up is written", () => {
    const over = { now: START + 9000, step: "after" as const };
    expect(ids(over)).toEqual(["wrap:g1"]);
    expect(ids({ ...over, today: game({ wrapUp: false }) })).toEqual([]);
  });

  it("counts skaters who are neither out nor a Maybe, and none without a lineup", () => {
    const answers = [{ personId: "sam", status: "out" }];
    expect(skatersIn(game({ answers }))).toEqual({ forwards: 1, defenders: 1 });
    const maybe = [{ personId: "sam", status: "maybe" }];
    expect(skatersIn(game({ answers: maybe }))).toEqual(
      skatersIn(game({ answers })),
    );
    expect(skatersIn(game({ lineupEnabled: false }))).toBeNull();
  });
});

describe("whom the nudge button names", () => {
  const moe = person("moe", "Moe");
  const dee = person("dee", "Dee");

  it("is everybody, one by choice, or the only one", () => {
    expect(nudgeAim([moe, dee], 2)).toEqual({ target: undefined, gone: false });
    expect(nudgeAim([moe, dee], 2, moe)).toEqual({ target: moe, gone: false });
    expect(nudgeAim([moe], 1)).toEqual({ target: moe, gone: false });
  });

  it("stays on a pick who has answered, and is off", () => {
    expect(nudgeAim([dee, moe], 2, person("pat", "Pat")).gone).toBe(true);
    expect(nudgeAim([dee], 1, moe)).toEqual({ target: moe, gone: true });
  });

  it("puts the strip off only after all or the only one", () => {
    expect(afterNudge(undefined, 3)).toBe("later");
    expect(afterNudge(moe, 1)).toBe("later");
    expect(afterNudge(moe, 3)).toBe("clear");
  });
});

describe("who is in goal", () => {
  it("never names one who is out", () => {
    const out = [{ personId: "gil", status: "out" }];
    expect(inGoal(game())).toBe("Gil");
    expect(inGoal(game({ answers: out }))).toBeUndefined();
    const two = {
      slots: [seat("G1", "gil"), seat("G2", "pat")],
      state: "published",
    };
    expect(inGoal(game({ roster: two, answers: out }))).toBe("Pat");
  });
});
