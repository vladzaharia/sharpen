import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withdraw } from "../src/team/coaching/jobs";
import {
  habitKey,
  lineupKey,
  type RatingChange,
  type Reason,
  type Subject,
  stepKey,
} from "../src/team/coaching/rating-types";
import {
  type Answer,
  allowed,
  answersOf,
  rate,
  ratingsFor,
  ratingWrite,
} from "../src/team/coaching/ratings";
import {
  type CoachingActor,
  type HoneData,
  honeView,
  type Recap,
} from "../src/team/coaching/view";
import { filmDrill, filmPlan } from "../src/team/film-plan";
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
  written,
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

  it("keeps what was made of a comment until the comment itself changes", () =>
    run((sql) => {
      const key = first(sql);
      const kept = () =>
        sql
          .exec(
            "SELECT d.state,d.at=r.at AS stands FROM hone_ratings_read d JOIN hone_ratings r ON r.id=d.rating_id",
          )
          .toArray();
      press(sql, player, key, { verdict: "down", comment: "My knee" });
      sql.exec(`INSERT INTO hone_ratings_read(rating_id,at,version,state,tries)
        SELECT id,at,1,'aside',0 FROM hone_ratings`);
      press(sql, { ...player, now: now + 1 }, key, {
        verdict: "down",
        reason: "didntHappen",
      });
      expect(kept()).toEqual([{ state: "aside", stands: 1 }]);
      press(sql, { ...player, now: now + 2 }, key, {
        verdict: "down",
        comment: "Other words",
      });
      expect(kept()).toEqual([]);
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
        [player, written(honeView(sql, captain), true).key],
        [captain, written(honeView(sql, player)).key],
        [player, habitKey("nobody", "all")],
        [player, lineupKey("upcoming", swap()) ?? ""],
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
          {
            ...{ kind: "review", game: "all", who: "me" },
            ...{ role: "skater", topic: "film" },
          },
          ["notMe", "didntHappen", "notUseful"],
        ],
        [
          {
            ...{ kind: "review", game: "all", who: "team" },
            ...{ role: "skater", topic: "film" },
          },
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
      say("  Two\r\nlines\u202e and e\u0301 \u200f ");
      expect(comment()).toBe("Two\nlines and \u00e9");
      say("Too\tfar\u0000\u0007back");
      expect(comment()).toBe("Too far back");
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
          // Some of the steps: all of them are more presses than one hour takes.
          (key, i) => !key.startsWith("step:") || i % 29 === 0,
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

const swap = (gain = "More finish") => ({
  ...{ revision: 3, alternative: { from: "L1LW", to: "L2LW" } },
  comparison: { gains: [gain], costs: ["Less speed"] },
});
const recap = (role: "skater" | "goalie", game = "game"): Recap => {
  const raw = {
    ...{ personId: "t-a", gameId: game, startsAt: now - 2 * 86_400 },
    ...{ title: "Wolves", kind: "game", name: "", role, number: 85 },
    ...{ shifts: 9, seconds: 600, longest: 80, goalsFor: 1, goalsAgainst: 0 },
    ...{ partners: [], url: "", official: null },
  };
  const plan = filmPlan([raw]);
  return { ...raw, plan, drill: filmDrill(plan) };
};

describe("The written review", () => {
  it("goes when one of the films it was made of is withdrawn", () =>
    run((sql) => {
      film(sql, "older", seen, 5);
      const { key } = written(honeView(sql, player));
      const said = { verdict: "down", comment: "Why?" } as const;
      expect(press(sql, player, key, said)).toHaveProperty("rating");
      expect(sql.exec("SELECT films FROM hone_ratings").one()).toEqual({
        films: '["film-game","film-older"]',
      });
      withdraw(
        sql,
        {
          ...{ ...captain, manager: true, timeZone: "UTC" },
        } as unknown as Parameters<typeof withdraw>[1],
        "older",
      );
      expect(rows(sql)).toEqual([]);
    }));

  it.each(["older", "game"])(
    "goes with the film %s, though the older one had expired when more was said",
    (gone) =>
      run((sql) => {
        const day = 86_400;
        film(sql, "older", seen, 5);
        const { key } = written(honeView(sql, player));
        press(sql, player, key, { verdict: "down", comment: "Why?" });
        // Past the older film's 180 days, and not yet past the other's.
        const later = { ...player, now: now + 176 * day };
        const today = written(honeView(sql, later));
        const more = { verdict: "down", reason: "notUseful" } as const;
        expect(press(sql, later, today.key, more)).toEqual({
          rating: { ...more, noted: true },
        });
        expect(sql.exec("SELECT films FROM hone_ratings").one()).toEqual({
          films: '["film-game","film-older"]',
        });
        withdraw(
          sql,
          {
            ...{ ...captain, manager: true, timeZone: "UTC" },
          } as unknown as Parameters<typeof withdraw>[1],
          gone,
        );
        expect(rows(sql)).toEqual([]);
      }),
  );

  it("is one of a goalie and another of a skater", () =>
    run((sql) => {
      const data = honeView(sql, player);
      const self = {
        ...data.practice,
        self: { ...data.practice.self, id: "t-a" },
      } as HoneData["practice"];
      const of = (role: "skater" | "goalie") => {
        const some = { ...data, practice: self, reviews: [recap(role)] };
        const evidence = data.evidence && { ...data.evidence, personal: [] };
        return written({ ...some, evidence });
      };
      const both = {
        ...{ ...data, practice: self },
        evidence: data.evidence && { ...data.evidence, personal: [] },
        reviews: [recap("skater"), recap("goalie")],
      };
      const [net, out] = [of("goalie"), of("skater")];
      expect(net.advice.topic ?? out.advice.topic).toBeUndefined();
      expect(net.key).not.toBe(out.key);
      expect(rate(sql, player, both, net.key, { verdict: "up" })).toEqual({
        rating: { verdict: "up" },
      });
      const [row] = sql.exec("SELECT key,said FROM hone_ratings").toArray();
      expect(row?.key).toBe("me.goalie.film");
      expect(row?.said).toContain(net.advice.notes[0]?.text);
      expect(
        ratingsFor(sql, player, answersOf(sql, player, both)).mine,
      ).toEqual({ [net.key]: { verdict: "up" } });
    }));

  it("is gone once its words are others, and never keeps today's for them", () =>
    run((sql) => {
      const old = written(honeView(sql, player));
      film(sql, "newer", seen, 1);
      const today = written(honeView(sql, player));
      expect(today.advice.topic).toBe(old.advice.topic);
      expect(press(sql, player, old.key, { verdict: "up" })).toEqual({
        gone: true,
      });
      expect(rows(sql)).toEqual([]);
      press(sql, player, today.key, { verdict: "up" });
      expect(sql.exec("SELECT said FROM hone_ratings").one().said).toBe(
        today.advice.notes.map((n) => `${n.heading}\n${n.text}`).join("\n"),
      );
    }));
});

describe("A suggested swap", () => {
  it("is gone once the lineup or what it gains is another", () =>
    run((sql) => {
      const next = { id: "upcoming" } as HoneData["next"];
      const view = (draft: object) =>
        ({ ...honeView(sql, captain), next, draft }) as HoneData;
      const key = lineupKey("upcoming", swap()) ?? "";
      const put = (draft: object) =>
        rate(sql, captain, view(draft), key, { verdict: "up" });
      expect(put(swap("Better entries"))).toEqual({ gone: true });
      expect(put({ ...swap(), revision: 4 })).toEqual({ gone: true });
      expect(put(swap())).toEqual({ rating: { verdict: "up" } });
      expect(lineupKey("upcoming", { ...swap(), alternative: null })).toBe(
        undefined,
      );
    }));
});

describe("The hourly limit", () => {
  it("holds for every way in, for one account and one hour", () =>
    run((sql) => {
      const key = first(sql);
      const data = honeView(sql, player);
      const go = (who = player) => rate(sql, who, data, key, { verdict: "up" });
      for (let i = 0; i < 120; i++) expect(go()).toHaveProperty("rating");
      expect(go({ ...player, now: now + 600 })).toEqual({
        ...{ bad: "Try again in 50 min.", wait: 3000 },
      });
      expect(go({ ...player, userId: "100000000000000099" })).toHaveProperty(
        "rating",
      );
      expect(go({ ...player, now: now + 3600 })).toHaveProperty("rating");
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
