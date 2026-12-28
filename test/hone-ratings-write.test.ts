import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  habitKey,
  lineupKey,
  type RatingChange,
  type Reason,
  reviewKey,
  type Subject,
  stepKey,
} from "../src/team/coaching/rating-types";
import {
  type Answer,
  allowed,
  answersOf,
  ratingsFor,
  ratingWrite,
} from "../src/team/coaching/ratings";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import {
  again,
  captain,
  db,
  deliver,
  film,
  mate,
  now,
  player,
  plays,
  press,
  reading,
  type Seen,
  seed,
} from "./hone-ratings-fixture";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const seen: Seen[] = [
  [100, "press2", false, 85],
  [200, "press2", true, 85],
  [300, "press2", false, 71],
  [400, "press2", false, 0],
  [500, "scout0", true, null],
];
const run = (check: (sql: SqlStorage) => void) =>
  db((sql) => {
    seed(sql, seen);
    check(sql);
  });
const rows = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT person_id,kind,verdict,reason,comment,first,at FROM hone_ratings ORDER BY person_id,key",
    )
    .toArray();
const mine = (sql: SqlStorage, who: CoachingActor = player) =>
  honeView(sql, who).rate?.mine;
const first = (sql: SqlStorage, who: CoachingActor = player) => {
  const [key] = plays(sql, who);
  if (!key) throw new Error("No play");
  return key;
};

describe("What a thumb leaves", () => {
  it("keeps one row through every change, and none after it is taken back", () =>
    run((sql) => {
      const key = first(sql);
      const steps: [RatingChange, object | null][] = [
        [{ verdict: "up" }, { verdict: "up" }],
        [
          { verdict: "up", comment: " Yes " },
          { verdict: "up", noted: true },
        ],
        [{ verdict: "up" }, { verdict: "up", noted: true }],
        // Another thumb is another answer: nothing said with the first stays.
        [{ verdict: "down" }, { verdict: "down" }],
        [
          { verdict: "down", reason: "didntHappen" },
          { verdict: "down", reason: "didntHappen" },
        ],
        [
          { verdict: "down", comment: "No" },
          { verdict: "down", reason: "didntHappen", noted: true },
        ],
        [{ verdict: "down", reason: null, comment: "" }, { verdict: "down" }],
      ];
      for (const [i, [change, rating]] of steps.entries()) {
        const who = { ...player, now: now + i };
        expect(press(sql, who, key, change)).toEqual({ rating });
        expect(mine(sql)).toEqual({ [key]: rating });
        expect(rows(sql)).toHaveLength(1);
      }
      expect(rows(sql)[0]).toMatchObject({ first: now, at: now + 6 });
      // Delivered twice, and late.
      press(sql, { ...player, now: now + 9 }, key, { verdict: "down" });
      expect(rows(sql)[0]).toMatchObject({ first: now, at: now + 6 });
      for (let i = 0; i < 2; i++)
        expect(press(sql, player, key, { verdict: null })).toEqual({
          rating: null,
        });
      expect(rows(sql)).toEqual([]);
      expect(mine(sql)).toEqual({});
    }));

  it("is the person's own, and says nothing to anybody else", () =>
    run((sql) => {
      const key = first(sql);
      press(sql, player, key, { verdict: "down", comment: "Secret words" });
      expect(rows(sql)).toMatchObject([{ person_id: "t-a" }]);
      for (const who of [mate, captain]) expect(mine(sql, who)).toEqual({});
      const team = plays(sql, captain);
      expect(team).toContain(key);
      expect(press(sql, captain, key, { verdict: "up" })).toEqual({
        rating: { verdict: "up" },
      });
      expect(rows(sql)).toMatchObject([
        { person_id: "t-a", verdict: "down" },
        { person_id: "t-c", verdict: "up", comment: null },
      ]);
      expect(JSON.stringify(honeView(sql, player))).not.toContain("Secret");
    }));

  it("refuses what this person may not see, in the words for what is gone", () =>
    run((sql) => {
      const own = first(sql);
      const theirs = first(sql, mate);
      expect(theirs).not.toBe(own);
      const gone = { gone: true };
      for (const [who, key] of [
        [player, theirs],
        [mate, own],
        [player, "play:nothing.us.press2"],
        [player, own.replace("press2", "press1")],
        [player, own.replace(".us.", ".them.")],
        [player, "step:nothing.nothing"],
        [player, reviewKey("all", "team", "press2")],
        [captain, reviewKey("all", "me", "press2")],
        [player, habitKey("nobody", "all")],
        [player, lineupKey("upcoming", "L1LW", "L2LW")],
        [{ ...player, personId: undefined }, own],
        [{ ...player, review: true }, own],
      ] as [CoachingActor, string][])
        expect(press(sql, who, key, { verdict: "up" })).toEqual(gone);
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      expect(press(sql, player, own, { verdict: "up" })).toEqual(gone);
      expect(honeView(sql, player).rate).toBeUndefined();
      sql.exec("UPDATE team_hone SET plus_enabled=1");
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',0)");
      expect(press(sql, player, own, { verdict: "up" })).toEqual(gone);
      expect(honeView(sql, player).rate).toBeUndefined();
      expect(rows(sql)).toEqual([]);
    }));

  it("takes only the reasons an answer can have", () =>
    run((sql) => {
      const facts = { game: "game", fixture: "f", at: 1, observed: false };
      const play = (about: "me" | "mate" | "team" | "them"): Subject => ({
        ...{ kind: "play", metric: "press2", side: "us", number: null },
        ...{ ...facts, about },
      });
      const subjects: [Subject, Reason[]][] = [
        [play("me"), ["notMe", "didntHappen", "notUseful"]],
        ...(["mate", "team", "them"] as const).map(
          (about): [Subject, Reason[]] => [
            play(about),
            ["didntHappen", "notUseful"],
          ],
        ),
        [{ kind: "step", step: "s", drill: "d" }, ["notUseful"]],
        [
          { kind: "habit", opponent: "o", metric: "all" },
          ["wrongTeam", "didntHappen", "notUseful"],
        ],
        [
          { kind: "lineup", game: "g", from: "a", to: "b", revision: 1 },
          ["wrongPosition", "notUseful"],
        ],
        [
          { kind: "review", game: "all", who: "me", topic: "film" },
          ["notMe", "didntHappen", "notUseful"],
        ],
        [
          { kind: "review", game: "all", who: "team", topic: "film" },
          ["didntHappen", "notUseful"],
        ],
      ];
      const key = first(sql);
      const view = honeView(sql, player);
      const real = answersOf(sql, player, view).get(key);
      for (const [subject, reasons] of subjects)
        for (const reason of [
          "notMe",
          "didntHappen",
          "notUseful",
          "wrongTeam",
          "wrongPosition",
        ] as Reason[])
          expect([subject.kind, reason, allowed(subject, reason)]).toEqual([
            subject.kind,
            reason,
            reasons.includes(reason),
          ]);
      expect(real?.subject).toMatchObject({ kind: "play", about: "me" });
      expect(
        press(sql, player, key, { verdict: "up", reason: "notMe" }),
      ).toHaveProperty("bad");
      expect(
        press(sql, player, key, { verdict: "down", reason: "wrongTeam" }),
      ).toHaveProperty("bad");
      expect(rows(sql)).toEqual([]);
    }));

  it("keeps a comment as it was meant, and refuses one that is too long whole", () =>
    run((sql) => {
      const key = first(sql);
      const comment = () => rows(sql)[0]?.comment;
      const say = (words: string) =>
        press(sql, player, key, { verdict: "down", comment: words });
      say("  Two\r\nlines\u0000\u202e and e\u0301 \u200f ");
      expect(comment()).toBe("Two\nlines and \u00e9");
      const long = "\u{1f3d2}".repeat(300);
      expect(say(long)).toEqual({ rating: { verdict: "down", noted: true } });
      expect(comment()).toBe(long);
      expect(say(`${long}x`)).toEqual({ bad: "Keep it to 300 characters." });
      expect(comment()).toBe(long);
      expect(
        press(sql, player, key, { verdict: null, comment: "x" }),
      ).toHaveProperty("bad");
    }));

  it("checks the shape of what a page sends", () => {
    const good = { team: "t", subject: "step:a.b", verdict: "up" };
    expect(ratingWrite(good)).toEqual(good);
    for (const patch of [
      { extra: 1 },
      { person: "t-b" },
      { verdict: "maybe" },
      { verdict: undefined },
      { subject: "" },
      { subject: "x".repeat(201) },
      { reason: "other" },
      { comment: 3 },
      { team: 1 },
    ])
      expect(ratingWrite({ ...good, ...patch })).toBeUndefined();
  });

  it("knows what made each kind of answer, and names nobody in its words", () =>
    run((sql) => {
      film(sql, "older", seen, 5);
      const view = honeView(sql, captain);
      const answers = answersOf(sql, captain, view);
      const kinds = new Map<string, Answer>();
      for (const answer of answers.values())
        kinds.set(answer.subject.kind, answer);
      expect([...kinds.keys()]).toEqual(
        expect.arrayContaining(["play", "habit", "review", "step"]),
      );
      for (const [key, answer] of answers) {
        expect(key.length).toBeLessThanOrEqual(200);
        expect(answer.said().trim()).not.toBe("");
        expect(answer.said()).not.toMatch(/Player t-/);
        expect(() => JSON.stringify(answer.made())).not.toThrow();
      }
      const step = [...answers].find(([, a]) => a.subject.kind === "step");
      expect(step?.[1]).toMatchObject({ maker: "rules" });
      if (step?.[1].subject.kind === "step")
        expect(step[0]).toBe(
          stepKey(step[1].subject.step, step[1].subject.drill),
        );
      expect(ratingsFor(sql, captain, answers).mine).toEqual({});
    }));

  it("rates every answer of a view and finds each again", () =>
    run((sql) => {
      film(sql, "older", seen, 5);
      for (const who of [player, captain]) {
        const keys = [...answersOf(sql, who, honeView(sql, who)).keys()].filter(
          (key, i) => !key.startsWith("step:") || i % 9 === 0,
        );
        for (const key of keys)
          expect([key, press(sql, who, key, { verdict: "up" })]).toEqual([
            key,
            { rating: { verdict: "up" } },
          ]);
        expect(Object.keys(mine(sql, who) ?? {}).sort()).toEqual(keys.sort());
        expect(
          sql
            .exec(
              "SELECT count(*) n FROM hone_ratings WHERE person_id=?",
              who.personId ?? "",
            )
            .one().n,
        ).toBe(keys.length);
      }
    }));
});

describe("A film that is read again", () => {
  it.each([
    [1.9, true],
    [2.1, false],
  ])("finds the play %s seconds away: %s", (gap, found) =>
    run((sql) => {
      const before = first(sql);
      press(sql, player, before, { verdict: "down", reason: "notMe" });
      again(sql, "game", [
        [100 + gap, "press2", false, 85],
        [200, "press2", true, 85],
      ]);
      const [after] = plays(sql);
      expect(after).not.toBe(before);
      expect(mine(sql)).toEqual(
        found && after ? { [after]: { verdict: "down", reason: "notMe" } } : {},
      );
    }),
  );

  it("gives a rating to the nearest play alone, and to none of another kind or sweater", () =>
    run((sql) => {
      press(sql, player, first(sql), { verdict: "down" });
      again(sql, "game", [
        [98.2, "press2", false, 85],
        [100.4, "press2", false, 85],
        [100, "press1", false, 85],
        [100, "press2", false, 71],
      ]);
      const near = plays(sql).filter((key) => mine(sql)?.[key]);
      expect(near).toHaveLength(1);
      expect(
        honeView(sql, player)
          .evidence?.personal.flatMap((f) => f.games[0]?.clips ?? [])
          .find((c) => c.rate === near[0]),
      ).toMatchObject({ at: 100.4 });
      for (const who of [mate, captain]) expect(mine(sql, who)).toEqual({});
    }));

  it("asks again after another reading of the play, except who it was", () =>
    run((sql) => {
      press(sql, player, first(sql), { verdict: "down" });
      again(sql, "game", [[100, "press2", true, 85]]);
      expect(mine(sql)).toEqual({});
      again(sql, "game", [[100, "press2", false, 85]]);
      const key = first(sql);
      expect(mine(sql)).toEqual({ [key]: { verdict: "down" } });
      press(sql, player, key, { verdict: "down", reason: "notMe" });
      again(sql, "game", [[100, "press2", true, 85]]);
      expect(mine(sql)).toEqual({
        [first(sql)]: { verdict: "down", reason: "notMe" },
      });
      // Taken back on the new reading, it is gone for the old one too.
      press(sql, player, first(sql), { verdict: null });
      expect(rows(sql)).toEqual([]);
    }));

  it("stays one rating with a second film of the same game", () =>
    run((sql) => {
      press(sql, player, first(sql), { verdict: "up" });
      reading(sql, "second", "game");
      sql.exec("UPDATE hone_jobs SET fixture='other' WHERE id='second'");
      deliver(sql, "second", [[100.5, "press2", false, 85]]);
      const rated = Object.keys(mine(sql) ?? {});
      expect(rated.length).toBeGreaterThan(0);
      for (const key of rated) press(sql, player, key, { verdict: "down" });
      expect(rows(sql)).toHaveLength(1);
    }));
});
