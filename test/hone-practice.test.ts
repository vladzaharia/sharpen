import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceKey } from "../src/mobile/model";
import { deviceTraining } from "../src/mobile/training";
import { playerTeams } from "../src/player/games";
import { changeBlock } from "../src/team/blocks";
import { pickedName } from "../src/team/coaching/discord-sessions";
import {
  applyPractice,
  notePassed,
  practiceState,
  prepareRallyRemoval,
  rallyHistory,
  withdrawBlockedSkates,
} from "../src/team/coaching/practice";
import type { PracticeActor } from "../src/team/coaching/practice-api";
import { gameWho } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { effectiveRank, setOverride } from "../src/team/ranks";
import { summaries, validSetup } from "../src/training/summary";
import { guildId, workshop } from "./helpers";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ranks = {
  captainRoleId: "captain-role",
  alternateRoleId: "alternate-role",
};
const user = (id: string, staff = false): PracticeActor => ({
  userId: id,
  rankRoles: ranks,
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
function grant(
  sql: SqlStorage,
  id: string,
  rank: "captain" | "alternate" | "player" | null,
) {
  setOverride(
    sql,
    { administrator: true },
    "t",
    `t-${id}`,
    rank,
    "test",
    undefined,
    { captainRoleId: "", alternateRoleId: "" },
  );
}
function publish(
  sql: SqlStorage,
  owner = user("c", true),
  participants = group.participants,
) {
  applyPractice(sql, owner, 0, { ...group, participants });
  const result = applyPractice(sql, owner, 1, { op: "share" });
  const share = result.shared.find((entry) => entry.mine);
  if (!share) throw new Error("Missing session");
  return share.id;
}
function run(check: (sql: SqlStorage, storage: DurableObjectStorage) => void) {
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
    check(sql, state.storage);
  });
}
describe("Training in the Workshop", () => {
  it("keeps a player's done steps and focus, and refuses a stale write", () =>
    run((sql) => {
      grant(sql, "a", "player");
      sql.exec(
        "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES('t',1,1,1)",
      );
      const actor = user("a");
      const done = {
        op: "step",
        position: "skater",
        skill: "short-shifts",
        done: true,
      };
      expect(applyPractice(sql, actor, 0, done)).toMatchObject({
        revision: 1,
        steps: { "short-shifts": actor.now },
      });
      expect(() => applyPractice(sql, actor, 0, done)).toThrow(
        "Your plan changed.",
      );
      expect(applyPractice(sql, actor, 1, done).steps).toEqual({
        "short-shifts": actor.now,
      });
      const started = applyPractice(sql, actor, 2, {
        op: "start",
        position: "skater",
        skill: "quick-turn-up",
      });
      expect(started.goals).toEqual({ skater: "quick-turn-up" });
      expect(Object.keys(started.steps ?? {}).length).toBeGreaterThan(3);
      grant(sql, "c", "captain");
      expect(() => applyPractice(sql, user("c", true), 0, done)).toThrow(
        "Use Stride for personal training.",
      );
    }));
  it("names somebody picked from another team as every screen does", () =>
    run((sql) => {
      sql.exec("UPDATE people SET name='Hollander' WHERE id='t-d'");
      sql.exec("UPDATE profiles SET person_id='t-d' WHERE discord_id='d'");
      const sent = { d: { nick: "kimbo" }, x: { nick: "Sam" } };
      const data = { resolved: { members: sent } };
      expect(pickedName(sql, data, "d")).toBe("Hollander");
      expect(pickedName(sql, data, "x")).toBe("Sam");
      expect(pickedName(sql, {}, "x")).toBe("<@x>");
    }));
  it("requires a linked, current captain or alternate in the same team for private history", () =>
    run((sql, storage) => {
      const actor = { ...user("a"), guildId, admin: false, review: false };
      const keep = {
        id: "keep",
        at: actor.now,
        drills: [28],
        people: 1,
        goalie: true,
        minutes: 6,
      };
      const log = [keep, { ...keep, id: "one", at: actor.now - 60 }];
      const change = {
        op: "forget-rally",
        kind: "ice",
        revision: 1,
        id: "one",
      } as const;
      grant(sql, "a", "captain");
      grant(sql, "b", "alternate");
      sql.exec("INSERT INTO team_hone(team_id,enabled) VALUES('t',1),('u',1)");
      sql.exec(
        "INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES('t','a',1,1,?)",
        JSON.stringify({ favorites: [], plan: null, log }),
      );
      expect(rallyHistory(sql, actor)).toEqual({ revision: 1, ice: log });
      for (const override of [
        { staff: true },
        { admin: true },
        { readOnly: true },
        { review: true },
        { personId: undefined },
        { personId: "t-b" },
        { userId: "b" },
        { ...user("b") },
        { teamId: "u" },
      ]) {
        const other = { ...actor, ...override };
        expect(rallyHistory(sql, other)).toBeUndefined();
        expect(() => prepareRallyRemoval(sql, other, 0, change)()).toThrow();
      }
      sql.exec(
        "INSERT INTO members(id,name,left_at) VALUES('a','Former player',1)",
      );
      expect(rallyHistory(sql, actor)).toBeUndefined();
      expect(() => prepareRallyRemoval(sql, actor, 0, change)()).toThrow();
      sql.exec("UPDATE members SET left_at=NULL WHERE id='a'");
      sql.exec("UPDATE profiles SET person_id='u-a' WHERE discord_id='a'");
      expect(rallyHistory(sql, actor)).toBeUndefined();
      expect(() => prepareRallyRemoval(sql, actor, 0, change)()).toThrow();
      expect(
        sql.exec("SELECT revision FROM hone_practice").one().revision,
      ).toBe(1);
      sql.exec("UPDATE profiles SET person_id='t-a' WHERE discord_id='a'");
      storage.transactionSync(prepareRallyRemoval(sql, actor, 0, change));
      expect(rallyHistory(sql, actor)).toEqual({ revision: 2, ice: [keep] });
      expect(sql.exec("SELECT staff FROM hone_practice").one().staff).toBe(1);
    }));

  it("prioritizes workouts, ice plans and saved drills across teams before limiting widget choices", () =>
    run((sql) => {
      const actor = user("a");
      const { rank } = gameWho(
        sql,
        ranks,
        { manager: false },
        { id: actor.userId },
      );
      const ctx = {
        sql,
        actorId: actor.userId,
        personId: actor.personId,
        rank,
        teamOn: true,
      };
      const add = (id: string, name: string) => {
        sql.exec("INSERT INTO teams(id,name) VALUES(?,?)", id, name);
        sql.exec(
          "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES(?,'t-a','test',1)",
          id,
        );
      };
      for (let n = 1; n <= 13; n++) add(`a${n}`, `A${n}`);
      add("bad?id", "A");
      add("fav", "X");
      add("ice", "Y");
      add("away", `${"Z".repeat(63)}🏒`);
      sql.exec(
        "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES('away',1,1,1)",
      );
      applyPractice(sql, { ...actor, teamId: "fav" }, 0, {
        op: "favorite",
        drill: 5,
        save: true,
      });
      applyPractice(sql, { ...actor, teamId: "ice" }, 0, {
        ...group,
        participants: [],
      });
      applyPractice(sql, { ...actor, teamId: "away" }, 0, {
        op: "strength",
        move: "start",
        key: "squat",
      });
      const teams = playerTeams(ctx);
      const rows = deviceTraining(ctx, guildId, "player", teams);
      expect(rows).toHaveLength(12);
      expect(new Set(rows.map((r) => r.teamId)).size).toBe(12);
      expect(rows.slice(0, 4).map((r) => r.id)).toEqual([
        "away",
        "ice",
        "fav",
        "a1",
      ]);
      expect(rows[0]?.team).toBe("Z".repeat(63));
      expect(rows[1]?.ice).not.toHaveProperty("pace");
      expect(rows[2]?.teamId).toBe(deviceKey(guildId, "fav"));
      expect(deviceTraining(ctx, guildId, "gameday", teams)).toEqual([]);
      expect(
        deviceTraining(
          { ...ctx, personId: undefined },
          guildId,
          "player",
          teams,
        ),
      ).toEqual([]);
      expect(
        deviceTraining({ ...ctx, personId: "t-b" }, guildId, "player", teams),
      ).toEqual([]);
      sql.exec(
        "INSERT INTO members(id,name,left_at) VALUES('a','Former player',1)",
      );
      expect(deviceTraining(ctx, guildId, "player", teams)).toEqual([]);
    }));

  it("never promotes a shared plan, another member's saves or a suggested drill into a player's widget", () =>
    run((sql) => {
      grant(sql, "c", "captain");
      publish(sql);
      applyPractice(sql, user("b"), 0, {
        op: "favorite",
        drill: 8,
        save: true,
      });
      const actor = user("a");
      const { rank } = gameWho(
        sql,
        ranks,
        { manager: false },
        { id: actor.userId },
      );
      const ctx = {
        sql,
        actorId: actor.userId,
        personId: actor.personId,
        rank,
        teamOn: true,
      };
      expect(practiceState(sql, actor).shared).toHaveLength(1);
      const rows = () =>
        deviceTraining(ctx, guildId, "player", playerTeams(ctx));
      const library = [
        {
          teamId: deviceKey(guildId, "t"),
          id: "t",
          team: "Team t",
          tier: "hone",
        },
      ];
      expect(rows()).toEqual(library);
      sql.exec("INSERT INTO person_blocks VALUES('block','a','c','player',1)");
      expect(rows()).toEqual(library);
      expect(practiceState(sql, actor).shared).toEqual([]);
    }));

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
  it("keeps how a session went for its owner alone, changed and cleared by them", () =>
    run((sql) => {
      grant(sql, "c", "captain");
      const done = {
        op: "complete",
        people: 1,
        goalie: false,
        drills: [14],
      } as const;
      const note = "Hollander's passes, my hands";
      const first = applyPractice(sql, user("a"), 0, {
        ...done,
        feel: 2,
        note: ` ${note} `,
      });
      expect(first.log).toMatchObject([{ feel: 2, note }]);
      const id = first.log[0]?.id as string;
      for (const reader of [user("b"), user("c", true), user("a", true)]) {
        const read = JSON.stringify(practiceState(sql, reader));
        expect(read).not.toContain(note);
        expect(read).not.toContain('"feel"');
      }
      for (const bad of [{ feel: 4 }, { note: 7 }, { note: "x".repeat(301) }])
        expect(() =>
          applyPractice(sql, user("a"), 1, { op: "remark", id, ...bad }),
        ).toThrow();
      expect(() =>
        applyPractice(sql, user("b"), 0, { op: "remark", id, note: "Mine" }),
      ).toThrow("Session unavailable.");
      expect(() =>
        applyPractice(sql, user("c", true), 0, { op: "remark", id }),
      ).toThrow();
      const edited = applyPractice(sql, user("a"), 1, {
        op: "remark",
        id,
        note: "Head up",
      });
      expect(edited.log[0]).toMatchObject({ note: "Head up" });
      expect(edited.log[0]).not.toHaveProperty("feel");
      const cleared = applyPractice(sql, user("a"), 2, {
        op: "remark",
        id,
        note: "  ",
      });
      expect(cleared.log[0]).not.toHaveProperty("note");
      expect(applyPractice(sql, user("a"), 3, done).log[0]).not.toHaveProperty(
        "feel",
      );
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
      grant(sql, "a", "captain");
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
  it("keeps a saved plan's share through its changes and stops it for its owner only", () =>
    run((sql) => {
      const b = user("b");
      publish(sql, b);
      const edit = (revision: number, drills: number[]) =>
        applyPractice(sql, b, revision, { ...group, op: "edit", drills });
      const [drill] = practiceState(sql, b).plan?.drills ?? [];
      if (drill === undefined) throw new Error("Missing drill");
      const id = practiceState(sql, b).plan?.shareId;
      expect(practiceState(sql, b).shared[0]?.id).toBe(id);
      edit(2, []);
      expect(practiceState(sql, b).plan?.shareId).toBe(id);
      expect(() =>
        applyPractice(sql, user("a"), 0, { op: "unshare", id }),
      ).toThrow();
      // Shared again once changed, the new version takes the old one's place.
      edit(3, [drill]);
      const next = applyPractice(sql, b, 4, { op: "share" });
      expect(next.shared.map((s) => [s.id, s.drills])).toEqual([[id, [drill]]]);
      expect(next.plan?.shareId).toBe(id);
      // Withdrawn, the plan no longer names it.
      const gone = applyPractice(sql, b, 5, { op: "unshare", id });
      expect(gone.plan?.shareId).toBeUndefined();
      expect(applyPractice(sql, b, 6, group).plan?.shareId).toBeUndefined();
    }));
  it("tells a share's id to its owner only, and nobody how far a run came", () =>
    run((sql) => {
      const a = user("a"),
        b = user("b");
      const drills = applyPractice(sql, a, 0, group).plan?.drills;
      notePassed(sql, a, 1);
      const id = applyPractice(sql, a, 1, { op: "share" }).plan?.shareId;
      const read = practiceState(sql, b);
      expect(read.shared.map((s) => [s.id, s.mine, s.shareId])).toEqual([
        [id, false, undefined],
      ]);
      expect(JSON.stringify(read.shared)).not.toContain('"ran"');
      const copy = applyPractice(sql, b, 0, { op: "copy", id }).plan;
      expect(copy?.shareId).toBeUndefined();
      expect(copy?.ran).toBeUndefined();
      // No field of a change claims the share or a run.
      const forged = applyPractice(sql, b, 1, {
        ...group,
        op: "edit",
        setup: { ...setup, ran: 3, shareId: id },
        shareId: id,
        ran: 3,
        drills,
      }).plan;
      expect(forged?.shareId).toBeUndefined();
      expect(forged?.ran).toBeUndefined();
      expect(() => applyPractice(sql, b, 2, { op: "unshare", id })).toThrow();
    }));
  it("gives a changed shared plan its new list of players, also after a withdrawal", () =>
    run((sql) => {
      const a = user("a");
      const go = (change: object) =>
        applyPractice(sql, a, practiceState(sql, a).revision, change);
      const readers = () =>
        ["b", "c", "d"].filter(
          (id) => practiceState(sql, user(id)).shared.length,
        );
      const drills = go(group).plan?.drills;
      const share = (participants: string[]) => {
        go({ ...group, op: "edit", drills, participants });
        return go({ op: "share" }).plan?.shareId;
      };
      const id = go({ op: "share" }).plan?.shareId;
      expect(readers()).toEqual(["b"]);
      expect(share(["t-a", "t-c"])).toBe(id);
      expect(readers()).toEqual(["c"]);
      // Withdrawn by a block, the row stays behind with an empty plan.
      withdrawBlockedSkates(sql, "t-c", "t-a");
      expect(readers()).toEqual([]);
      expect(share(["t-a", "t-d"])).not.toBe(id);
      expect(readers()).toEqual(["d"]);
    }));
  it("logs a session at the hour it stopped", () =>
    run((sql) => {
      const done = { op: "complete", drills: [6], people: 1, goalie: false };
      const [entry] = applyPractice(sql, user("a"), 0, {
        ...done,
        elapsed: 600,
        ago: 10_800,
      }).log;
      expect(entry?.at).toBeLessThanOrEqual(Date.now() / 1000 - 10_800 + 1);
      expect(entry && entry.at - (entry.started ?? 0)).toBe(600);
      expect(() =>
        applyPractice(sql, user("a"), 1, { ...done, ago: -1 }),
      ).toThrow();
    }));
  it("logs the minutes of a session with no drill finished", () =>
    run((sql) => {
      const none = { op: "complete", drills: [], people: 1, goalie: false };
      const [entry] = applyPractice(sql, user("a"), 0, {
        ...none,
        elapsed: 390,
      }).log;
      expect(entry).toMatchObject({ minutes: 6, drills: [] });
      expect(entry && entry.at - (entry.started ?? 0)).toBe(390);
      // Under a minute, no start, a start in the future and longer than a day.
      for (const elapsed of [59, undefined, -600, 24 * 60 * 60 + 1])
        expect(() =>
          applyPractice(sql, user("a"), 1, { ...none, elapsed }),
        ).toThrow();
      const [long] = applyPractice(sql, user("a"), 1, {
        ...none,
        elapsed: 24 * 60 * 60,
      }).log;
      expect(long?.minutes).toBe(120);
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

describe("Shared practice privacy", () => {
  it("withdraws a staff session from every recipient after reassignment", () =>
    run((sql) => {
      grant(sql, "c", "captain");
      const id = publish(sql);
      const a = user("a");
      expect(practiceState(sql, a).shared).toMatchObject([{ id, mine: false }]);
      grant(sql, "c", "alternate");
      expect(practiceState(sql, a).shared).toHaveLength(1);
      grant(sql, "c", "player");
      grant(sql, "d", "captain");
      expect(effectiveRank(sql, ranks, "t-c", "t")).toBe("player");
      expect(practiceState(sql, a).shared).toEqual([]);
      expect(practiceState(sql, user("d", true)).shared).toEqual([]);
      expect(() => applyPractice(sql, a, 0, { op: "copy", id })).toThrow(
        /unavailable/,
      );
      expect(() =>
        applyPractice(sql, user("c", true), 2, { op: "share" }),
      ).toThrow();
      grant(sql, "c", "captain");
      expect(practiceState(sql, user("b")).shared).toEqual([]);
      expect(() =>
        applyPractice(sql, user("c", true), 2, { op: "share" }),
      ).toThrow(/changed/);
    }));

  it.each([
    ["c", "a", "b"],
    ["a", "c", "b"],
    ["b", "a", "c"],
    ["a", "b", "c"],
  ])("when %s blocks %s, hides the whole session from %s", (from, to, third) =>
    run((sql) => {
      grant(sql, "c", "captain");
      const id = publish(sql);
      const observer = user(third, third === "c");
      const before = practiceState(sql, observer);
      expect(before.shared).toHaveLength(1);
      sql.exec(
        "INSERT INTO person_blocks VALUES('block',?,?,'player',1)",
        from,
        to,
      );
      expect(() =>
        applyPractice(sql, observer, before.revision, { op: "copy", id }),
      ).toThrow(/unavailable/);
      for (const viewer of [observer, user("a"), user("b"), user("c", true)])
        expect(practiceState(sql, viewer).shared).toEqual([]);
      const c = user("c", true);
      expect(() =>
        applyPractice(sql, c, practiceState(sql, c).revision, {
          op: "share",
        }),
      ).toThrow();
      sql.exec("DELETE FROM person_blocks");
      expect(practiceState(sql, observer).shared).toEqual([]);
      expect(() => applyPractice(sql, c, 2, { op: "share" })).toThrow(
        /changed/,
      );
    }),
  );

  it("lets only the same account revoke across roles and expires old confirmations", () =>
    run((sql) => {
      grant(sql, "c", "captain");
      const id = publish(sql);
      const c = user("c");
      const stop = { op: "unshare", id };
      expect(practiceState(sql, c)).toMatchObject({
        plan: null,
        shared: [{ id, mine: true }],
      });
      expect(() => applyPractice(sql, user("b"), 0, stop)).toThrow(
        /unavailable/,
      );
      const saved = applyPractice(sql, c, 0, {
        op: "favorite",
        drill: 2,
        save: true,
      });
      expect(() => applyPractice(sql, c, 0, stop)).toThrow(/changed/);
      grant(sql, "c", "player");
      expect(applyPractice(sql, c, saved.revision, stop)).toMatchObject({
        plan: null,
        shared: [],
        favorites: [2],
      });
      grant(sql, "c", "alternate");
      expect(practiceState(sql, user("a")).shared).toEqual([]);
      expect(() =>
        applyPractice(sql, user("c", true), 2, { op: "share" }),
      ).toThrow(/changed/);
      expect(() => applyPractice(sql, c, 2, stop)).toThrow(/unavailable/);
    }));

  it("requires the current account, active team and an eligible group even for a direct copy", () =>
    run((sql) => {
      grant(sql, "c", "captain");
      const id = publish(sql);
      const a = user("a");
      const copy = { op: "copy", id };
      for (const actor of [
        { ...a, userId: "d" },
        { ...a, personId: "t-d" },
        { ...a, teamId: "u" },
        { ...a, staff: true },
      ]) {
        expect(practiceState(sql, actor)).toMatchObject({
          shared: [],
          roster: [],
          self: null,
          priorities: [],
        });
        expect(() => applyPractice(sql, actor, 0, copy)).toThrow(
          /Team unavailable/,
        );
      }
      expect(practiceState(sql, a).shared).toHaveLength(1);
      sql.exec("UPDATE teams SET archived_at=1 WHERE id='t'");
      expect(practiceState(sql, a).shared).toEqual([]);
      expect(() => applyPractice(sql, a, 0, copy)).toThrow(/Team unavailable/);
      sql.exec("UPDATE teams SET archived_at=NULL WHERE id='t'");
      sql.exec(
        "DELETE FROM team_players WHERE team_id='t' AND person_id='t-b'",
      );
      expect(() => applyPractice(sql, a, 0, copy)).toThrow(/Plan unavailable/);
      expect(practiceState(sql, a).shared).toEqual([]);
    }));

  it.each(["a", "c"])(
    "never hands a snapshot to the next account linked to %s",
    (id) =>
      run((sql) => {
        grant(sql, "c", "captain");
        const session = publish(sql);
        sql.exec("UPDATE profiles SET person_id='u-d' WHERE discord_id=?", id);
        sql.exec(
          "UPDATE profiles SET person_id=? WHERE discord_id='d'",
          `t-${id}`,
        );
        const replacement = { ...user(id, id === "c"), userId: "d" };
        expect(practiceState(sql, replacement).shared).toEqual([]);
        expect(() =>
          applyPractice(sql, replacement, 0, { op: "copy", id: session }),
        ).toThrow(/unavailable/);
        expect(practiceState(sql, user("b")).shared).toEqual([]);
        expect(() =>
          applyPractice(sql, replacement, 0, { op: "unshare", id: session }),
        ).toThrow(/unavailable/);
      }),
  );

  it("ignores an old staff grant and hides a departed teammate without mutating paused storage", () =>
    run((sql) => {
      sql.exec(
        `INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t','team-role','test',0)`,
      );
      sql.exec(
        "UPDATE profiles SET roles=? WHERE discord_id='c'",
        JSON.stringify(["team-role", ranks.captainRoleId]),
      );
      const c = user("c", true);
      const id = publish(sql, c);
      expect(practiceState(sql, user("a")).shared).toHaveLength(1);
      expect(() =>
        applyPractice(sql, { ...c, roles: ["team-role"] }, 2, { op: "share" }),
      ).toThrow(/Team unavailable/);
      grant(sql, "c", "player");
      expect(
        practiceState(sql, { ...c, roles: ["team-role", ranks.captainRoleId] })
          .plan,
      ).toBeNull();
      const paused = { ...user("a"), readOnly: true };
      expect(practiceState(sql, paused).shared).toEqual([]);
      expect(() => applyPractice(sql, paused, 0, { op: "copy", id })).toThrow(
        /Team unavailable/,
      );
      grant(sql, "c", null);
      expect(practiceState(sql, user("a")).shared).toHaveLength(1);
      sql.exec(
        "INSERT INTO members(id,name,left_at) VALUES ('b','Former player',1)",
      );
      expect(practiceState(sql, user("a")).shared).toEqual([]);
      expect(practiceState(sql, c).revision).toBe(3);
    }));

  it("uses the verified Workshop actor and current rank settings across eviction and replay", async () => {
    await workshop().bootstrap(guildId);
    await run(() => {});
    const teamRole = "100000000000000116";
    const captain = "100000000000000117";
    await runInDurableObject(workshop(), (_, state) => {
      const { kv, sql } = state.storage;
      kv.put("settings", {
        ...kv.get<Record<string, unknown>>("settings"),
        captainRoleId: captain,
      });
      sql.exec(
        "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t',?,'test',0)",
        teamRole,
      );
      sql.exec(
        "UPDATE profiles SET discord_id='account-private' WHERE discord_id='c'",
      );
    });
    const coach = {
      id: "account-private",
      roles: [teamRole, captain],
      name: "Coach",
      permissions: "0",
    };
    const peer = { id: "a", roles: [], name: "Peer", permissions: "0" };
    const write = (revision: number, change: object) => ({
      action: "practice",
      requestId: crypto.randomUUID(),
      revision,
      change,
    });
    const send = write(1, { op: "share" });
    await workshop().honePanel(coach, "gameday", "t", write(0, group));
    const responses = await Promise.all([
      workshop().honePanel(coach, "gameday", "t", send),
      workshop().honePanel(coach, "gameday", "t", send),
    ]);
    const result = await workshop().honePanel(peer, "player", "t");
    for (const response of [...responses, result]) {
      expect(response).toMatchObject({
        result: { practice: { shared: [{ owner: "Player t-c" }] } },
      });
      expect(JSON.stringify(response)).not.toMatch(
        /account-private|rankRoles|binding|roles|10000000000000011[67]/,
      );
    }
    await evictDurableObject(workshop());
    const former = { ...coach, roles: [teamRole] };
    expect(
      await workshop().honePanel(former, "gameday", "t", send),
    ).toMatchObject({ denied: true });
    const current = await workshop().honePanel(peer, "player", "t");
    expect(current).toMatchObject({ result: { practice: { shared: [] } } });
    expect(
      await workshop().honePanel(coach, "gameday", "t", send),
    ).toMatchObject({ result: { practice: { shared: [], revision: 3 } } });
  });

  it("logs a session once when two tabs send it", async () => {
    await workshop().bootstrap(guildId);
    await run(() => {});
    const player = { id: "a", roles: [], name: "Peer", permissions: "0" };
    const requestId = crypto.randomUUID();
    const log = (revision: number) =>
      workshop().honePanel(player, "player", "t", {
        action: "practice",
        requestId,
        revision,
        change: { op: "complete", drills: [6], people: 1, goalie: false },
      });
    await log(0);
    await log(0);
    const after = await log(1);
    expect(after).toMatchObject({ result: { practice: { revision: 1 } } });
    expect(
      (after as unknown as { result: { practice: { log: [] } } }).result
        .practice.log,
    ).toHaveLength(1);
  });
});

describe("Withdrawal when someone blocks a teammate", () => {
  function blockThenUndo(sql: SqlStorage, from: string, to: string) {
    const who = gameWho(sql, ranks, { manager: false }, { id: from });
    const id = changeBlock(
      sql,
      who,
      { action: "block", source: "player", team: "t", person: `t-${to}` },
      1,
      undefined,
    );
    changeBlock(sql, who, { action: "unblock", id }, 2, undefined);
  }
  it.each([
    ["c", "a"],
    ["a", "b"],
  ])(
    "withdraws just the affected snapshots when %s blocks %s, even without an intervening view",
    (from, to) =>
      run((sql, storage) => {
        grant(sql, "c", "captain");
        const removed = publish(sql);
        const kept = publish(sql, user("a"), ["t-a", "t-d"]);
        expect(() =>
          storage.transactionSync(() => {
            blockThenUndo(sql, from, to);
            throw new Error("rollback");
          }),
        ).toThrow("rollback");
        expect(practiceState(sql, user("b")).shared).toMatchObject([
          { id: removed },
        ]);
        storage.transactionSync(() => blockThenUndo(sql, from, to));
        expect(practiceState(sql, user("b")).shared).toEqual([]);
        expect(practiceState(sql, user("a")).shared).toMatchObject([
          { id: kept },
        ]);
        expect(practiceState(sql, user("a")).revision).toBe(2);
        expect(() =>
          applyPractice(sql, user("c", true), 2, { op: "share" }),
        ).toThrow(/changed/);
        expect(() =>
          applyPractice(sql, user("b"), 0, { op: "copy", id: removed }),
        ).toThrow(/unavailable/);
        expect(
          applyPractice(sql, user("c"), 0, { op: "unshare", id: removed })
            .shared,
        ).toEqual([]);
      }),
  );
  it("keeps blocking available without the practice tables", () =>
    run((sql) => {
      sql.exec(
        "DROP TABLE hone_skaters; DROP TABLE hone_skates; DROP TABLE hone_practice",
      );
      blockThenUndo(sql, "a", "b");
      expect(sql.exec("SELECT 1 FROM person_blocks").toArray()).toEqual([]);
    }));
  it("keeps a note for next time through every change, for its writer alone", () =>
    run((sql) => {
      grant(sql, "c", "captain");
      const owner = user("c", true);
      let state = applyPractice(sql, owner, 0, group);
      const send = (change: object) => {
        state = applyPractice(sql, owner, state.revision, change);
        return state.plan?.note;
      };
      expect(send({ op: "note", note: " Bring more pucks " })).toBe(
        "Bring more pucks",
      );
      expect(() => send({ op: "note", note: "x".repeat(301) })).toThrow();
      expect(send(group)).toBe("Bring more pucks");
      expect(send({ ...group, op: "edit", drills: state.plan?.drills })).toBe(
        "Bring more pucks",
      );
      expect(send({ op: "share", participants: group.participants })).toBe(
        "Bring more pucks",
      );
      const share = state.shared.find((entry) => entry.mine);
      expect(share).not.toHaveProperty("note");
      const reader = practiceState(sql, user("a"));
      expect(JSON.stringify(reader)).not.toContain("Bring more pucks");
      expect(send({ op: "copy", id: share?.id })).toBe("Bring more pucks");
      expect(send({ op: "note", note: "" })).toBeUndefined();
    }));
});
