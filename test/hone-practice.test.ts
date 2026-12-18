import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { changeBlock } from "../src/team/blocks";
import { applyPractice, practiceState } from "../src/team/coaching/practice";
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
  setOverride(sql, { administrator: true }, "t", `t-${id}`, rank, "test");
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
});
