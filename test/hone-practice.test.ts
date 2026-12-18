import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPractice, practiceState } from "../src/team/coaching/practice";
import type { PracticeActor } from "../src/team/coaching/practice-api";
import { teamModule } from "../src/team/module";
import { summaries, validSetup } from "../src/training/summary";
import { workshop } from "./helpers";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const user = (id: string, staff = false): PracticeActor => ({
  userId: id,
  personId: `t-${id}`,
  staff,
  now: 1800000000,
  teamId: "t",
  priorities: [14],
});
const setup = {
  people: 2,
  goalie: false,
  minutes: 30,
  small: false,
  basics: false,
};
const group = { op: "build", setup, participants: ["t-a", "t-b"] };
function run(check: (sql: SqlStorage) => void) {
  return runInDurableObject(workshop(), (_, state) => {
    const { sql } = state.storage;
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    for (const id of ["a", "b", "c", "d"])
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,?,'[]')",
        id,
        `t-${id}`,
      );
    check(sql);
  });
}
describe("Training in the Workshop", () => {
  it("isolates saved drills and logs by actor, team and role, rejecting stale changes", () =>
    run((sql) => {
      const a = user("a");
      const save = { op: "favorite", drill: 2, save: true };
      expect(applyPractice(sql, a, 0, save).favorites).toEqual([2]);
      expect(() => applyPractice(sql, a, 0, save)).toThrow(/changed/);
      for (const peer of [user("b"), user("a", true), { ...a, teamId: "u" }])
        expect(practiceState(sql, peer).favorites).toEqual([]);
      const log = applyPractice(sql, a, 1, {
        op: "complete",
        people: 1,
        goalie: false,
        drills: [8],
      }).log;
      expect(log[0]?.minutes).toBe(summaries[8]?.minutes);
      expect(
        applyPractice(sql, a, 2, { op: "forget", id: log[0]?.id }).log,
      ).toEqual([]);
      expect(() => applyPractice(sql, a, 3, { ...save, drill: 500 })).toThrow();
    }));
  it("checks setup fit, group limits and planned time including resets", () =>
    run((sql) => {
      for (const people of [1, 2, 3])
        for (const goalie of [true, false]) {
          const a = user("a");
          const result = applyPractice(sql, a, practiceState(sql, a).revision, {
            ...group,
            setup: { ...setup, people, goalie },
            participants: [],
          });
          expect(result.plan?.drills.length).toBeGreaterThan(0);
          expect(
            result.plan?.drills.every((d) => validSetup(d, people, goalie)),
          ).toBe(true);
          expect(
            result.plan?.drills.reduce(
              (t, i) => t + (summaries[i]?.minutes ?? Infinity),
              4,
            ),
          ).toBeLessThanOrEqual(30);
        }
      for (const bad of [
        { setup: { ...setup, people: 4 } },
        { participants: ["t-a", "u-a"] },
        { participants: ["t-a", "t-a"] },
        { op: "edit", drills: [8, 8] },
        { op: "edit", setup: { ...setup, minutes: 5 }, drills: [8] },
        { op: "edit", drills: [28] },
      ])
        expect(() =>
          applyPractice(sql, user("b"), 0, { ...group, ...bad }),
        ).toThrow();
    }));
  it("shares a snapshot only with its participants and supports withdrawal", () =>
    run((sql) => {
      const a = user("a", true),
        b = user("b");
      const original = applyPractice(sql, a, 0, group);
      expect(practiceState(sql, b).shared).toEqual([]);
      const share = applyPractice(sql, a, 1, { op: "share" }).shared[0];
      if (!share) throw new Error("No share for selected players");
      expect(share.mine).toBe(true);
      expect(practiceState(sql, b).shared[0]?.mine).toBe(false);
      expect(practiceState(sql, user("c", true)).shared).toEqual([]);
      expect(() =>
        applyPractice(sql, user("c"), 0, { op: "copy", id: share.id }),
      ).toThrow();
      expect(() =>
        applyPractice(sql, b, 0, { op: "unshare", id: share.id }),
      ).toThrow();
      expect(
        applyPractice(sql, b, 0, { op: "copy", id: share.id }).plan,
      ).toEqual(original.plan);
      applyPractice(sql, a, 2, { op: "unshare", id: share.id });
      expect(practiceState(sql, b).shared).toEqual([]);
    }));
  it("applies blocks in both directions and rechecks roles on every read", () =>
    run((sql) => {
      const a = user("a"),
        b = user("b");
      applyPractice(sql, a, 0, group);
      applyPractice(sql, a, 1, { op: "share" });
      sql.exec("INSERT INTO person_blocks VALUES ('id','b','a','player',0)");
      expect(practiceState(sql, b).shared).toEqual([]);
      expect(practiceState(sql, a).plan?.participants).toEqual([]);
      expect(() => applyPractice(sql, a, 2, { op: "share" })).toThrow();
      sql.exec("DELETE FROM person_blocks");
      sql.exec(
        "DELETE FROM team_players WHERE team_id='t' AND person_id='t-b'",
      );
      expect(practiceState(sql, b).shared).toEqual([]);
    }));
});
