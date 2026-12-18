import { describe, expect, it } from "vitest";
import { slotOrder } from "../src/team/roster";
import {
  bannerAlerts,
  effectiveAnswers,
  effectiveLineup,
  effectiveMethod,
  methodOp,
  moveOp,
} from "../web/apps/gameday/lineup-model";
import {
  applySaved,
  classifyGameday,
  followers,
  type Game,
  gamedayWiring,
  gameTeam,
  rollGroups,
  stampMark,
} from "../web/apps/gameday/ops";
import { createQueue } from "../web/apps/queue-controller";
import { memoryStore, type Op } from "../web/apps/queue-store";

const game = {
  id: "g1",
  roster: {
    state: "published",
    revision: 3,
    staged: 0,
    published: null,
    slots: [
      { slot: "L1C", personId: "a", position: "C", line: 1, locked: false },
      { slot: "L1W1", personId: "b", position: "W", line: 1, locked: false },
      { slot: "L2C", personId: null, position: "C", line: 2, locked: false },
    ],
  },
  answers: [{ personId: "c", status: "out", version: 2 }],
  alerts: [
    { id: "x", kind: "late-out" },
    { id: "y", kind: "cancelled" },
  ],
} as unknown as Game;

const op = (payload: object) => ({ payload });

describe("Game Day lineup on the device", () => {
  it("orders the same places on Game Day while retaining empty seats and scratches only in the lineup", () => {
    const ids = [
      "SC1",
      "UN1",
      "S2",
      "S10",
      "legacy",
      "P1R",
      "P1L",
      "L10C",
      "L2W2",
      "L2C",
      "L2W1",
      "G2",
      "G1",
    ];
    const occupied = ids.filter((id) => id !== "L10C");
    const snapshot = {
      ...game,
      people: occupied.map((id) => ({ id, name: id })),
      answers: [],
      roster: {
        ...game.roster,
        slots: ids.map((slot) => ({
          slot,
          personId: occupied.includes(slot) ? slot : null,
          position: "X",
        })),
      },
    } as unknown as Game;
    const filled = [
      ["Goalie", ["G1", "G2"]],
      ["Line 2", ["L2W1", "L2C", "L2W2"]],
      ["Pair 1", ["P1L", "P1R"]],
      ["Spare", ["legacy", "S10", "S2"]],
      ["Not placed", ["UN1"]],
    ];
    expect(
      rollGroups(snapshot).lineup.map((group) => [
        group.title,
        group.rows.map((row) => row.person.id),
      ]),
    ).toEqual(filled);
    expect(
      effectiveLineup(snapshot, []).groups.map((group) => [
        group.title,
        group.rows.map((row) => row.slot),
      ]),
    ).toEqual([
      ...filled.slice(0, 2),
      ["Line 10", ["L10C"]],
      ...filled.slice(2),
      ["Scratch", ["SC1"]],
    ]);
    expect([...ids].sort(slotOrder)).toEqual([
      "L2W1",
      "L2C",
      "L2W2",
      "L10C",
      "P1L",
      "P1R",
      "G1",
      "G2",
      "legacy",
      "S2",
      "S10",
      "UN1",
      "SC1",
    ]);
  });

  it("shows unsent moves in order and never guesses the next revision", () => {
    const first = moveOp(game, "L1C", "L1W1");
    const second = moveOp(game, "L1W1", "L2C");
    expect(first.expectedRevision).toBe(3);
    expect(second.expectedRevision).toBe(3);
    const view = effectiveLineup(game, [op(first), op(second)]);
    const place = (slot: string) =>
      view.groups.flatMap((g) => g.rows).find((r) => r.slot === slot);
    expect(place("L1C")?.personId).toBe("b");
    expect(place("L2C")?.personId).toBe("a");
    expect(view.revision).toBe(3);
    expect(place("L2C")?.queued).toBe(true);
  });

  it("does not swap again a move the saved lineup already shows", () => {
    // Saved at revision 3; the cached lineup now holds it at revision 4.
    const saved = {
      ...game,
      roster: {
        ...game.roster,
        revision: 4,
        slots: [
          { slot: "L1C", personId: "b", position: "C", line: 1, locked: false },
          {
            slot: "L1W1",
            personId: "a",
            position: "W",
            line: 1,
            locked: false,
          },
          {
            slot: "L2C",
            personId: null,
            position: "C",
            line: 2,
            locked: false,
          },
        ],
      },
    } as unknown as Game;
    const answered = moveOp(game, "L1C", "L1W1");
    const next = { ...moveOp(game, "L1W1", "L2C"), after: "op1" };
    const view = effectiveLineup(saved, [op(answered), op(next)]);
    const place = (slot: string) =>
      view.groups.flatMap((g) => g.rows).find((r) => r.slot === slot);
    expect(place("L1C")?.personId).toBe("b");
    expect(place("L1C")?.queued).toBe(false);
    expect(place("L2C")?.personId).toBe("a");
  });

  it("shows an unsent answer on the saved version, never a guessed one", () => {
    const answers = effectiveAnswers(game, [
      op({
        action: "availability-for",
        gameId: "g1",
        personId: "c",
        status: "in",
        expectedVersion: 2,
      }),
    ]);
    expect(answers.get("c")).toEqual({
      status: "in",
      version: 2,
      queued: true,
    });
  });

  it("banners only the alerts the Lineup tab handles", () => {
    expect(bannerAlerts(game).map((a) => a.id)).toEqual(["x"]);
  });

  it("keeps staged edits and a claim through the queue, in order, once each", async () => {
    const calls: { payload: object; opId: string }[] = [];
    let id = 0;
    let online = false;
    const queue = createQueue<unknown>({
      store: memoryStore(),
      name: "gameday",
      post: async (payload, opId) => {
        calls.push({ payload, opId });
        return { saved: true };
      },
      online: () => online,
      now: () => 5000,
      setTimer: () => ({}),
      clearTimer: () => {},
      newId: () => `op${++id}`,
      onChange: () => {},
      classify: classifyGameday,
      onResult: () => {},
      onDrop: () => {},
      onHold: () => {},
      onExpired: () => {},
    });
    await queue.send({ action: "alert-claim", gameId: "g1", alertId: "x" });
    await queue.send(moveOp(game, "L1C", "L1W1"));
    await queue.send(moveOp(game, "L1W1", "L2C"));
    expect(calls).toEqual([]);
    online = true;
    await queue.replay();
    expect(calls.map((c) => (c.payload as { action: string }).action)).toEqual([
      "alert-claim",
      "roster-move",
      "roster-move",
    ]);
    expect(calls.map((c) => c.opId)).toEqual(["op1", "op2", "op3"]);
  });

  it("claim: a refused or held claim is kept; a lost claim is a result, not an error", () => {
    expect(classifyGameday({ code: "not-captain" })).toBe("hold");
    expect(classifyGameday({ code: "game-closed" })).toBe("drop");
  });

  it("shows the method with the last unsent change applied, and nothing without it", () => {
    const withMethod = { ...game, teamId: "t1", method: "smart" } as Game;
    expect(effectiveMethod(withMethod, [])).toEqual({
      method: "smart",
      queued: false,
    });
    expect(
      effectiveMethod(withMethod, [
        op(methodOp(withMethod, "traditional")),
        op(methodOp(withMethod, "smart")),
        op({ ...methodOp(withMethod, "traditional"), gameId: "other" }),
      ]),
    ).toEqual({ method: "smart", queued: true });
    // A player's read carries no method.
    expect(effectiveMethod(game, [])).toBeNull();
  });

  it("withdraws stale coaching links when the method grant or captain seat changes", () => {
    const team = {
      id: "t1",
      name: "Blue",
      color: "#1070cc",
      logo: null,
      minDressed: 8,
      hone: "plus" as const,
    };
    const enabled: Game = {
      ...game,
      method: "smart",
      team,
      teamId: team.id,
      revision: 12,
    };
    expect(gameTeam(enabled)?.hone).toBe("plus");
    const changed = applySaved(enabled, methodOp(enabled, "traditional"), {
      saved: true,
      changed: true,
      current: { method: "traditional", honeEnabled: false },
      revision: 13,
    });
    expect(gameTeam(changed)?.hone).toBe("training");
    expect(
      gameTeam({ ...enabled, team: { ...team, coaching: false } })?.hone,
    ).toBeUndefined();
    expect(gameTeam({ ...game, team })?.coaching).toBe(false);
    expect(gameTeam(enabled)?.hone).toBe("plus");
  });

  it("keeps Hone off when a queued choice or an older acknowledgement arrives after access changed", () => {
    const restricted = {
      ...game,
      teamId: "t1",
      method: "traditional",
      honeEnabled: false,
      revision: 12,
    } as Game;
    const smart = methodOp(restricted, "smart");
    expect(effectiveMethod(restricted, [op(smart)])).toMatchObject({
      method: "traditional",
      queued: false,
    });
    expect(
      applySaved(restricted, smart, {
        saved: true,
        changed: true,
        current: { method: "smart", honeEnabled: true },
        revision: 11,
      }),
    ).toMatchObject({ method: "traditional", honeEnabled: false });
    expect(
      applySaved(
        { ...restricted, honeEnabled: true },
        { ...smart, method: undefined, matchPositions: false },
        {
          saved: true,
          changed: true,
          current: {
            method: "traditional",
            honeEnabled: false,
            matchPositions: false,
          },
          revision: 13,
        },
      ),
    ).toMatchObject({ honeEnabled: false, matchPositions: false });
  });

  it("keeps independent pending choices and retires a withdrawn lineup on the device", () => {
    const current = {
      ...game,
      teamId: "t1",
      method: "traditional",
      lineupEnabled: true,
      matchPositions: true,
      people: [{ id: "b", name: "Taylor" }],
      information: { seated: ["b"] },
    } as Game;
    const patch = {
      action: "lineup-method" as const,
      gameId: "g1",
      teamId: "t1",
      lineupEnabled: false,
    };
    expect(
      effectiveMethod(current, [
        op({ ...patch, matchPositions: false }),
        op(patch),
        op({ ...patch, gameId: "elsewhere", lineupEnabled: true }),
      ]),
    ).toEqual({
      method: "traditional",
      queued: true,
      lineupEnabled: false,
      matchPositions: false,
    });
    const saved = applySaved(current, patch, {
      saved: true,
      changed: true,
      current: { lineupEnabled: false, matchPositions: true },
      revision: 8,
    });
    expect(saved).toMatchObject({
      method: "traditional",
      lineupEnabled: false,
      matchPositions: true,
      roster: null,
      fallbackLineup: ["b"],
    });
    expect(effectiveLineup(saved, []).groups).toEqual([]);
    expect(rollGroups(saved).lineup.map((group) => group.title)).toEqual([
      "In",
    ]);
  });
  it("sends the method for this game's team and takes the answer into the game", () => {
    const withMethod = { ...game, teamId: "t1", method: "smart" } as Game;
    const change = methodOp(withMethod, "traditional");
    expect(change).toEqual({
      action: "lineup-method",
      gameId: "g1",
      teamId: "t1",
      method: "traditional",
    });
    const saved = applySaved(withMethod, change, {
      saved: true,
      changed: true,
      current: { method: "traditional", teamId: "t1", gameId: "g1" },
      revision: 9,
    });
    expect(saved.method).toBe("traditional");
    expect(saved.savedRevision).toBe(9);
  });

  it("a move queued behind a method change keeps the revision it was made against", async () => {
    const withMethod = { ...game, teamId: "t1", method: "smart" } as Game;
    const change = { opId: "m1", payload: methodOp(withMethod, "traditional") };
    const queued = stampMark(moveOp(withMethod, "L1C", "L1W1"), withMethod, [
      change as never,
    ]);
    expect((queued as { after?: string }).after).toBe("m1");
    const follower = { opId: "m2", payload: queued, at: 1 } as never;
    const saved = {
      saved: true as const,
      changed: true,
      current: null,
      revision: 9,
    };
    const next = followers(change as never, saved, [follower]);
    expect(next).toHaveLength(1);
    const sent = next[0]?.payload as {
      expectedRevision: number;
      after?: string;
    };
    // The rebuild moved the lineup past revision 3: the server refuses this and the review takes it.
    expect(sent.expectedRevision).toBe(3);
    expect(sent.after).toBeUndefined();

    // The refusal goes to review and moves nobody.
    let cached = withMethod;
    const review: unknown[] = [];
    const conflicted = new Set<string>();
    const wiring = gamedayWiring({
      game: () => cached,
      setGame: (_id, update) => {
        cached = update(cached);
      },
      queue: () => undefined,
      conflicted,
      saveConflict: async (record) => {
        review.push(record);
      },
      now: () => 1,
      counts: { saved: 0, conflicted: 0 },
    });
    const before = cached.roster?.slots.map((slot) => slot.personId);
    await wiring.onResult(
      { ...(follower as object), payload: next[0]?.payload } as never,
      {
        conflict: {
          by: "Sam",
          at: 2,
          current: { revision: 4, slots: [] },
        },
      } as never,
    );
    expect(review).toHaveLength(1);
    expect(cached.roster?.slots.map((slot) => slot.personId)).toEqual(before);
  });

  it("holds a publish while an answer of its game is in conflict, and only that game's", () => {
    const conflicted = new Set<string>(["g1:answer:p1"]);
    const wiring = gamedayWiring({
      game: () => undefined,
      setGame: () => {},
      queue: () => undefined,
      conflicted,
      saveConflict: async () => {},
      now: () => 1,
      counts: { saved: 0, conflicted: 0 },
    });
    const publish = (action: string, gameId: string) =>
      ({
        opId: "o",
        at: 1,
        payload: { action, gameId, expectedRevision: 1 },
      }) as never;
    expect(wiring.blocked(publish("roster-publish", "g1"))).toBe(true);
    expect(wiring.blocked(publish("roster-update", "g1"))).toBe(true);
    expect(wiring.blocked(publish("roster-publish", "g2"))).toBe(false);
    conflicted.clear();
    expect(wiring.blocked(publish("roster-publish", "g1"))).toBe(false);
  });

  it("a failed read after a saved method change neither throws nor repeats the change", async () => {
    const withMethod = { ...game, teamId: "t1", method: "smart" } as Game;
    const change = { opId: "m1", payload: methodOp(withMethod, "traditional") };
    const queued = stampMark(moveOp(withMethod, "L1C", "L1W1"), withMethod, [
      change as never,
    ]);
    const follower = { opId: "m2", payload: queued, at: 1 } as never;
    let cached = withMethod;
    const updates: Op[] = [];
    let reads = 0;
    const wiring = gamedayWiring({
      game: () => cached,
      setGame: (_id, update) => {
        cached = update(cached);
      },
      queue: () => ({
        ops: () => [follower],
        update: async (item: Op) => {
          updates.push(item);
        },
      }),
      conflicted: new Set(),
      saveConflict: async () => {},
      refresh: async () => {
        reads += 1;
        throw new Error("offline");
      },
      now: () => 1,
      counts: { saved: 0, conflicted: 0 },
    });
    await expect(
      wiring.onResult(
        change as never,
        {
          saved: true,
          changed: true,
          current: { method: "traditional", teamId: "t1", gameId: "g1" },
          revision: 9,
        } as never,
      ),
    ).resolves.toBeUndefined();
    expect(reads).toBe(1);
    expect(cached.method).toBe("traditional");
    expect(updates).toHaveLength(1);
    const out = updates[0]?.payload as { expectedRevision: number };
    expect(out.expectedRevision).toBe(3);
  });
  it("a result queued behind a saved result is an edit of it: the last one wins, no conflict", () => {
    const score = (goalsFor: string, goalsAgainst: string) => ({
      action: "result-enter" as const,
      gameId: "g1",
      goalsFor,
      goalsAgainst,
      decidedIn: "regulation",
      expected: null,
    });
    const first = { opId: "r1", payload: score("3", "2"), at: 1 } as never;
    const second = { opId: "r2", payload: score("4", "2"), at: 2 } as never;
    const saved = {
      saved: true as const,
      changed: true,
      current: { goalsFor: 3, goalsAgainst: 2, decidedIn: "regulation" },
    };
    const next = followers(first, saved as never, [second]);
    expect(next).toHaveLength(1);
    const sent = next[0]?.payload as {
      goalsFor: string;
      expected: unknown;
    };
    expect(sent.goalsFor).toBe("4");
    expect(sent.expected).toEqual({
      goalsFor: 3,
      goalsAgainst: 2,
      decidedIn: "regulation",
    });
  });

  it("three results queued in a row each go out on the score the one before saved", () => {
    const entry = (opId: string, goalsFor: string) =>
      ({
        opId,
        at: 1,
        payload: {
          action: "result-enter",
          gameId: "g1",
          goalsFor,
          goalsAgainst: "2",
          decidedIn: "REG",
          expected: null,
        },
      }) as never;
    const answer = (goalsFor: number) =>
      ({
        saved: true,
        changed: true,
        current: { goalsFor, goalsAgainst: 2, decidedIn: "REG" },
      }) as never;
    const [one, two, three] = [
      entry("r1", "3"),
      entry("r2", "4"),
      entry("r3", "5"),
    ];
    const afterOne = followers(one, answer(3), [two, three]);
    expect(
      afterOne.map(
        (o) =>
          (o.payload as { expected: { goalsFor: number } }).expected.goalsFor,
      ),
    ).toEqual([3, 3]);
    const afterTwo = followers(afterOne[0] as never, answer(4), [
      afterOne[1] as never,
    ]);
    expect(afterTwo).toHaveLength(1);
    const last = afterTwo[0]?.payload as {
      goalsFor: string;
      expected: { goalsFor: number };
    };
    expect(last.goalsFor).toBe("5");
    expect(last.expected.goalsFor).toBe(4);
  });

  it("a queued result that conflicts after another Captain saved a score says so and keeps their score", async () => {
    let cached = { ...game, teamId: "t1", result: null } as Game;
    const notices: string[] = [];
    const review: unknown[] = [];
    const wiring = gamedayWiring({
      game: () => cached,
      setGame: (_id, update) => {
        cached = update(cached);
      },
      queue: () => undefined,
      conflicted: new Set<string>(),
      saveConflict: async (record) => {
        review.push(record);
      },
      notice: (text: string) => notices.push(text),
      now: () => 1,
      counts: { saved: 0, conflicted: 0 },
    });
    await wiring.onResult(
      {
        opId: "r1",
        at: 1,
        payload: {
          action: "result-enter",
          gameId: "g1",
          goalsFor: "1",
          goalsAgainst: "0",
          decidedIn: "REG",
          expected: null,
        },
      } as never,
      {
        conflict: {
          by: "Sam",
          at: 2,
          current: { goalsFor: 6, goalsAgainst: 1, decidedIn: "REG" },
        },
      } as never,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("Sam");
    expect(review).toHaveLength(0);
    expect(cached.result).toMatchObject({ goalsFor: 6, goalsAgainst: 1 });
  });
});
