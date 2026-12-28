import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { drillsFor, stepsFor } from "../src/team/coaching/next-step";
import type { PracticeState } from "../src/team/coaching/practice-api";
import { decisionExample } from "../src/team/coaching/practice-reads";
import { habitKey, stepKey } from "../src/team/coaching/rating-types";
import { benchReads, briefing } from "../src/team/coaching/reads";
import { overallReview } from "../src/team/coaching/review-coach";
import { stepCard } from "../src/team/coaching/step-card";
import type { Finding, Metric } from "../src/team/coaching/topics";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import {
  again,
  captain,
  db,
  film,
  mate,
  now,
  player,
  plays,
  press,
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

const own = (sql: SqlStorage, key: Metric, who = player) => {
  const { evidence } = honeView(sql, who);
  const f = (who.staff ? evidence?.team : evidence?.personal)?.find(
    (f) => f.key === key,
  );
  if (!f) throw new Error(`no ${key}`);
  return f;
};
const topicsOf = (sql: SqlStorage, who = player) => {
  const { evidence } = honeView(sql, who);
  return (who.staff ? evidence?.team : evidence?.personal)?.map((f) => f.key);
};
const not = (reason: "notMe" | "didntHappen" | "notUseful") => ({
  verdict: "down" as const,
  reason,
});

/** Everything a view counts or praises, in no order. */
function numbers(sql: SqlStorage, who: CoachingActor) {
  const data = honeView(sql, who);
  const e = data.evidence;
  const of = (findings: Finding[] = []) =>
    findings
      .map((f) => ({
        ...{ key: f.key, hits: f.hits, seen: f.seen, unclear: f.unclear },
        games: f.games.map(({ clips, ...g }) => ({
          ...g,
          clips: clips.map((c) => c.id).sort(),
        })),
        // The words and the praise of this topic, whatever its place among the others.
        read: overallReview([f], [], { data, staff: who.staff }).advice,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  return {
    personal: of(e?.personal),
    team: of(e?.team),
    group: of(e?.group),
    scouts: e?.scouts.map((s) => [s.id, of(s.findings), of(s.group)]),
    players: e?.players.map((p) => [p.id, of(p.findings)]),
    matchups: e?.matchups.map((m) => [m.id, of(m.findings)]),
    bench: of(benchReads(e).map((r) => r.finding)),
    draft: data.draft,
    counts: data.learning?.cards
      .map((c) => [c.id, ...c.samples.map((s) => [s.game, s.count])])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  };
}

/** The same numbers on every run. */
function dice(seed: number) {
  let x = seed;
  return (below: number) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return Math.floor((x / 2147483648) * below);
  };
}

describe("counts", () => {
  it.each([1, 2, 3])(
    "stay as the film was read, for everybody, whatever is rated: %d",
    async (start) => {
      const metrics: Metric[] = ["press2", "finish", "offside", "retrieval"];
      const roll = dice(start);
      const some = (count: number): Seen[] =>
        Array.from({ length: count }, (_, i): Seen => {
          const who = [85, 85, 71, 0, null][roll(5)] ?? null;
          return [
            100 + i * 60,
            who === null ? "scout0" : (metrics[roll(4)] ?? "press2"),
            who === null || roll(2) === 0,
            who,
          ];
        });
      const [one, two] = [some(14), some(10)];
      let pressed = 0;
      await db((sql) => {
        seed(sql, one);
        film(sql, "older", two, 5);
        const everybody = [player, mate, captain];
        const before = everybody.map((who) => numbers(sql, who));
        for (const who of everybody)
          for (const key of plays(sql, who)) {
            const change = [
              not("notMe"),
              not("didntHappen"),
              not("notUseful"),
              { verdict: "up" as const },
            ][roll(4)];
            if (change && "rating" in press(sql, who, key, change)) pressed++;
          }
        expect(everybody.map((who) => numbers(sql, who))).toEqual(before);
      });
      expect(pressed).toBeGreaterThan(5);
    },
  );
});

describe("an own play that was not", () => {
  const seen: Seen[] = [
    [100, "press2", false, 85],
    [200, "press2", false, 85],
    [300, "press2", true, 85],
    [400, "press2", false, 71],
    [500, "finish", false, 85],
  ];
  const run = (check: (sql: SqlStorage) => void) =>
    db((sql) => {
      seed(sql, seen);
      check(sql);
    });

  it.each(["notMe", "didntHappen"] as const)(
    "leaves the first choice and the cards, stays last in its game, and comes back: %s",
    (reason) =>
      run((sql) => {
        const views = () =>
          [player, mate, captain].map((who) => honeView(sql, who));
        const before = views();
        const was = own(sql, "press2");
        const first = decisionExample(was)?.clip;
        const key = first?.rate ?? "";
        expect(press(sql, player, key, not(reason))).toHaveProperty("rating");

        const f = own(sql, "press2");
        expect(f.games[0]?.clips.map((c) => c.out)).toEqual([
          undefined,
          undefined,
          true,
        ]);
        expect(f.games[0]?.clips.at(-1)?.rate).toBe(key);
        const next = decisionExample(f)?.clip;
        expect(next).toBeDefined();
        expect(next?.rate).not.toBe(key);
        const jumps = honeView(sql, player).learning?.cards.flatMap((c) =>
          c.source === "personal"
            ? c.samples.flatMap((s) => [s.jump, s.other])
            : [],
        );
        expect(jumps?.length).toBeGreaterThan(0);
        expect(JSON.stringify(jumps)).not.toContain(`"${first?.id}"`);
        // For nobody else.
        expect(views().slice(1)).toEqual(before.slice(1));
        // The confirmation on the page still means the same film.
        expect(honeView(sql, player).reviewVersions).toEqual(
          before[0]?.reviewVersions,
        );

        press(sql, player, key, { verdict: null });
        expect(views()).toEqual(before);
      }),
  );

  it("leaves the count without a clip when none is left", () =>
    run((sql) => {
      for (const key of plays(sql)) press(sql, player, key, not("didntHappen"));
      const f = own(sql, "press2");
      expect([f.hits, f.seen]).toEqual([1, 3]);
      expect(decisionExample(f)).toBeUndefined();
      expect(f.games[0]?.clips.every((c) => c.out)).toBe(true);
    }));

  it("is not marked by the other thumbs", () =>
    run((sql) => {
      const [first = "", second = ""] = plays(sql);
      press(sql, player, first, not("notUseful"));
      press(sql, player, second, { verdict: "up" });
      expect(JSON.stringify(honeView(sql, player).evidence)).not.toContain(
        '"out"',
      );
    }));

  it("does not hide a teammate's play from a Captain who doubts it", () =>
    run((sql) => {
      for (const key of plays(sql, captain))
        press(sql, captain, key, not("didntHappen"));
      expect(JSON.stringify(honeView(sql, captain).evidence)).not.toContain(
        '"out"',
      );
    }));

  it("gives a Captain's staff lists what they put last", () =>
    run((sql) => {
      expect(honeView(sql, captain).evidence).not.toHaveProperty("last");
      const [key = ""] = plays(sql, captain);
      press(sql, captain, key, not("notUseful"));
      const { evidence, rate } = honeView(sql, captain);
      expect(rate?.last.topics).toEqual([key.split(".").at(-1)]);
      expect(evidence?.last).toEqual(rate?.last.topics);
      expect(honeView(sql, mate).evidence).not.toHaveProperty("last");
    }));

  it("counts again as the film says once it was read again", () =>
    run((sql) => {
      const [first = ""] = plays(sql);
      press(sql, player, first, not("didntHappen"));
      again(sql, "game", seen.slice(1));
      const f = own(sql, "press2");
      expect([f.hits, f.seen]).toEqual([1, 2]);
      expect(f.games[0]?.clips.some((c) => c.out)).toBe(false);
    }));
});

describe("a topic", () => {
  // Two plays that ask for work on each, so nothing but a rating orders them.
  const seen: Seen[] = [
    [100, "offside", true, 85],
    [200, "offside", true, 85],
    [250, "offside", false, 85],
    [300, "finish", false, 85],
    [400, "finish", false, 85],
    [450, "finish", true, 85],
  ];
  const run = (check: (sql: SqlStorage) => void) =>
    db((sql) => {
      seed(sql, seen);
      check(sql);
    });

  it.each(["offside", "finish"] as const)(
    "goes last when every play that asks for work on it is gone: %s",
    (metric) =>
      run((sql) => {
        const asks = (key: string) => {
          const c = own(sql, metric).games[0]?.clips.find(
            (c) => c.rate === key,
          );
          return c && c.matched === (metric === "offside");
        };
        const last = () => honeView(sql, player).rate?.last.topics;
        const before = topicsOf(sql);
        const [one = "", two = "", ...rest] = plays(sql).filter(asks);
        expect(rest).toEqual([]);
        const good = own(sql, metric).games[0]?.clips.find(
          (c) => c.matched !== (metric === "offside"),
        );
        press(sql, player, good?.rate ?? "", not("didntHappen"));
        press(sql, player, one, not("notMe"));
        expect(last()).toEqual([]);
        expect(topicsOf(sql)).toEqual(before);
        press(sql, player, two, not("didntHappen"));
        expect(last()).toEqual([metric]);
        expect(topicsOf(sql)?.at(-1)).toBe(metric);
        expect(topicsOf(sql)).toHaveLength(2);
        press(sql, player, two, { verdict: null });
        expect(topicsOf(sql)).toEqual(before);
      }),
  );

  it.each(["offside", "finish"] as const)(
    "that was not useful comes after the others for sixty days: %s",
    (metric) =>
      run((sql) => {
        const other = metric === "offside" ? "finish" : "offside";
        const view = (at = now) => honeView(sql, { ...player, now: at });
        const lead = (data = view()) =>
          overallReview(data.evidence?.personal ?? [], [], {
            data,
            staff: false,
          }).advice?.topic;
        const cards = (data = view()) =>
          data.learning?.cards
            .filter((c) => c.source === "personal")
            .map((c) => c.key);
        const before = view();
        const key = own(sql, metric).games[0]?.clips[0]?.rate ?? "";
        press(sql, player, key, not("notUseful"));
        const data = view();
        expect(topicsOf(sql)).toEqual([other, metric]);
        expect(lead()).toBe(other);
        expect(cards()).toEqual([other, metric]);
        expect(briefing(data, false)?.focus?.key).toBe(other);
        expect(new Set(data.practice.priorities)).toEqual(
          new Set(before.practice.priorities),
        );
        expect(honeView(sql, mate).rate?.last.topics).toEqual([]);
        const at = (days: number) =>
          view(now + days * 86_400).rate?.last.topics;
        expect(at(59)).toEqual([metric]);
        expect(at(60)).toEqual([]);
        press(sql, player, key, { verdict: null });
        expect(view()).toEqual(before);
      }),
  );

  it("that was put last in the written review can still get its comment", () =>
    run((sql) => {
      const data = honeView(sql, player);
      const lead = overallReview(data.evidence?.personal ?? [], [], {
        data,
        staff: false,
      }).advice?.topic;
      const { key } = written(data);
      press(sql, player, key, not("notUseful"));
      expect(honeView(sql, player).rate?.last.topics).toEqual([lead]);
      expect(
        press(sql, player, key, { ...not("notUseful"), comment: "Why this?" }),
      ).toEqual({
        rating: { verdict: "down", reason: "notUseful", noted: true },
      });
      expect(honeView(sql, player).rate?.mine[key]?.noted).toBe(true);
    }));

  it("with a thumb up wins a tie in the written review and nothing else", () =>
    run((sql) => {
      const lead = () => {
        const data = honeView(sql, player);
        return overallReview(data.evidence?.personal ?? [], [], {
          data,
          staff: false,
        }).advice?.topic;
      };
      const order = topicsOf(sql);
      const second = order?.find((k) => k !== lead()) ?? "finish";
      const key = own(sql, second).games[0]?.clips[0]?.rate ?? "";
      press(sql, player, key, { verdict: "up" });
      expect(lead()).toBe(second);
      expect(topicsOf(sql)).toEqual(order);
    }));
});

describe("a drill", () => {
  const run = (check: (sql: SqlStorage) => void) =>
    db((sql) => {
      seed(sql, []);
      check(sql);
    });
  // The person's own pick, with drills to choose between.
  const several = stepsFor("forward").find(
    (s) => drillsFor(s).filter((d) => d.people < 2).length > 1,
  );
  const card = (sql: SqlStorage, at = now, log?: PracticeState["log"]) => {
    const data = honeView(sql, { ...player, now: at });
    data.practice.goals = { skater: several?.id };
    if (log) data.practice.log = log;
    const found = stepCard(data, "skater");
    if (!found) throw new Error("no step");
    return found;
  };

  it("that was not useful comes after the step's others, for sixty days", () =>
    run((sql) => {
      const was = card(sql);
      const key = stepKey(was.step.id, was.drill.id);
      press(sql, player, key, not("notUseful"));
      expect(card(sql).step.id).toBe(was.step.id);
      expect(card(sql).drill.id).not.toBe(was.drill.id);
      expect(honeView(sql, mate).rate?.last.drills).toEqual([]);
      expect(card(sql, now + 60 * 86_400).drill.id).toBe(was.drill.id);
      press(sql, player, key, { verdict: null });
      expect(card(sql).drill.id).toBe(was.drill.id);
    }));

  it("is chosen as before when every drill of the step is last", () =>
    run((sql) => {
      const was = card(sql);
      for (const l of was.step.links)
        if (l.kind === "drill")
          press(sql, player, stepKey(was.step.id, l.id), not("notUseful"));
      expect(card(sql).drill.id).toBe(was.drill.id);
    }));

  it("with a thumb up wins only where the last time was the same", () =>
    run((sql) => {
      const was = card(sql);
      press(sql, player, stepKey(was.step.id, was.drill.id), not("notUseful"));
      const second = card(sql).drill;
      press(sql, player, stepKey(was.step.id, was.drill.id), { verdict: null });
      press(sql, player, stepKey(was.step.id, second.id), { verdict: "up" });
      expect(card(sql).drill.id).toBe(second.id);
      // Done yesterday: the one not done yet comes first, liked or not.
      const log = [{ at: now - 86_400, drills: [second.i] }];
      expect(card(sql, now, log as PracticeState["log"]).drill.id).toBe(
        was.drill.id,
      );
    }));
});

it("puts an opponent's habit last for one Captain, and never into what they may pin", () =>
  db((sql) => {
    const habits = ["scout0", "scout1", "scout2", "scout3"] as const;
    const seen = habits.flatMap((metric, i): Seen[] =>
      Array.from({ length: 5 - i }, (_, n) => [
        100 + i * 600 + n * 60,
        metric,
        true,
        null,
      ]),
    );
    seed(sql, seen);
    const order = (who: CoachingActor) =>
      honeView(sql, who).evidence?.scouts[0]?.findings.map((f) => f.key);
    const pins = () =>
      new Set(
        honeView(sql, captain)
          .learning?.cards.filter((c) => c.source === "opponent")
          .map((c) => c.id),
      );
    const [first = "scout0", ...rest] = order(captain) ?? [];
    const could = pins();
    const others = order(mate);
    const id = honeView(sql, captain).evidence?.scouts[0]?.id ?? "";
    press(sql, captain, habitKey(id, first), not("notUseful"));
    expect(order(captain)).toEqual([...rest, first]);
    expect(order(mate)).toEqual(others);
    expect(could.size).toBeGreaterThan(0);
    expect(pins()).toEqual(could);
  }));
