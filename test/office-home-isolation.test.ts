import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ACCESS_ERRORS, EDITOR_REFUSED } from "../src/copy";
import { MODULE_IDS, setModule } from "../src/core/module-registry";
import { Profiles } from "../src/profiles";
import { type Actor, DEFAULT_SETTINGS } from "../src/settings";
import { followedRinks, SEATTLE } from "../src/stick-puck/packs";
import { spSettings } from "../src/stick-puck/settings";
import { sourceCapabilities } from "../src/team/league/offer";
import { LEAGUE_SOURCE_IDS } from "../src/team/league/sources";
import { admin, channelId, guildId, nextId, workshop } from "./helpers";
import { brokenMode, stubState } from "./team-stub";

const managerRole = nextId();
const operatorRole = nextId();
const organizerRole = nextId();
const captainRole = nextId();
const as = (...roles: string[]): Actor => ({
  ...admin,
  permissions: "0",
  id: nextId(),
  roles,
});
const manager = as(managerRole);
const operator = as(operatorRole);
const settings = {
  ...DEFAULT_SETTINGS,
  managerRoleIds: [managerRole],
  operatorRoleId: operatorRole,
  organizerRoleId: organizerRole,
  captainRoleId: captainRole,
  announcementsChannelId: channelId,
  announcementChannelId: channelId,
  sharpening: { ...DEFAULT_SETTINGS.sharpening, panelChannelId: nextId() },
  team: { ...DEFAULT_SETTINGS.team, gamesChannelId: nextId() },
};
async function setup() {
  const stub = workshop();
  await stub.bootstrap(guildId);
  await runInDurableObject(stub, (_, { storage }) => {
    storage.kv.put("settings", settings);
  });
  return stub;
}

describe("Front Office Home", () => {
  it("respects independent grants and keeps a server without enabled modules usable", async () => {
    const stub = await setup();
    for (const actor of [as(), as(organizerRole), as(captainRole)]) {
      expect(await stub.officeHome(actor)).toBeNull();
    }
    const solo = await stub.officeHome(operator);
    expect(solo).toEqual({
      timeZone: settings.timeZone,
      registered: 0,
      sharpening: {
        completed: 0,
        served: 0,
        requests: 0,
        lowRings: 0,
        failedPanels: 0,
      },
    });
    const managing = await stub.officeHome(manager);
    expect(managing?.sharpening).toBeUndefined();
    expect(managing?.server?.ice).toBeUndefined();
    const both = await stub.officeHome(as(operatorRole, managerRole));
    expect(both?.server).toEqual(managing?.server);
    expect(both?.sharpening).toEqual(solo?.sharpening);
    await runInDurableObject(stub, (_, { storage }) => {
      for (const id of MODULE_IDS)
        setModule(storage, id, false, admin.id, Date.now());
    });
    expect(await stub.officeHome(operator)).toBeNull();
    for (const actor of [admin, manager]) {
      expect(await stub.registeredDirectory(actor)).toBeNull();
      expect(await stub.officeHome(actor)).toEqual({
        timeZone: settings.timeZone,
        server: { modulesOn: 0, unavailable: [], roles: 1, channels: 1 },
      });
    }
  });

  it("discards Sync history if the role or a source changes during the read", async () => {
    const stub = await setup();
    await runInDurableObject(stub, async (instance, { storage }) => {
      const beforeLoss = instance.syncHistory(manager);
      storage.kv.put("settings", { ...settings, managerRoleIds: [] });
      await expect(beforeLoss).rejects.toThrow(EDITOR_REFUSED.manager);
      if (!brokenMode) {
        const beforeSwitch = instance.syncHistory(admin);
        setModule(storage, "team", false, admin.id, Date.now());
        await expect(beforeSwitch).rejects.toThrow(ACCESS_ERRORS.stale);
      }
    });
  });

  it("counts live registrations beyond one page using the same filter as People", async () => {
    const stub = await setup();
    await runInDurableObject(stub, (_, { storage: { sql } }) => {
      const profiles = new Profiles(sql);
      sql.exec("INSERT INTO people(id) VALUES ('other')");
      for (let n = 0; n < 103; n++) {
        const actor = { ...as(), name: n === 100 ? "Zed" : "Skater" };
        profiles.ensure(actor);
        sql.exec(
          "UPDATE profiles SET registered_at = ?, preferred_hollow = 'radius-1_2' WHERE discord_id = ?",
          Date.now(),
          actor.id,
        );
        if (n === 101)
          sql.exec(
            "UPDATE members SET left_at = ? WHERE id = ?",
            Date.now(),
            actor.id,
          );
        if (n === 102)
          sql.exec(
            "UPDATE people SET merged_into = 'other' WHERE id = (SELECT person_id FROM profiles WHERE discord_id = ?)",
            actor.id,
          );
      }
      profiles.ensure(as());
      sql.exec(
        "INSERT INTO members(id, name) VALUES (?, 'No profile')",
        nextId(),
      );
    });
    const home = await stub.officeHome(operator);
    expect(home?.registered).toBe(101);
    const first = await stub.registeredDirectory(operator);
    expect(first?.total).toBe(home?.registered);
    expect(first?.profiles).toHaveLength(100);
    const second = await stub.registeredDirectory(operator, "", 100);
    expect(second?.profiles).toHaveLength(1);
    const searched = await stub.registeredDirectory(operator, "zed");
    expect(searched?.total).toBe(1);
    expect(searched?.profiles).toEqual(second?.profiles);
    expect((await stub.profileDirectory(operator)).total).toBe(104);
    if (!brokenMode) {
      const identity = await stub.registeredDirectory(manager, "zed");
      expect(identity?.total).toBe(1);
      expect(JSON.stringify(identity)).not.toContain("radius-1_2");
    }
  });

  it("matches completed work and accounts in Reports and counts beyond a page of requests", async () => {
    const stub = await setup();
    await runInDurableObject(stub, (_, { storage: { sql } }) => {
      for (const account of [operator, manager])
        new Profiles(sql).ensure(account);
      for (const [kind, id] of [
        ["completed", operator.id],
        ["completed", operator.id],
        ["completed", manager.id],
        ["completed", nextId()],
        ["reserved", manager.id],
        ["cancelled", operator.id],
      ] as const) {
        sql.exec(
          "INSERT INTO events (kind,session_id,user_id,hollow_id,created_at) VALUES (?, ?, ?, 'radius-1_2', ?)",
          kind,
          crypto.randomUUID(),
          id,
          Date.now(),
        );
      }
      sql.exec(`WITH RECURSIVE r(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM r WHERE n<201)
        INSERT INTO requests SELECT n,'radius-1_2','private',0 FROM r`);
      for (const [kind, error] of [
        ["panel", "private"],
        ["panel", null],
        ["panel", ""],
        ["session", "private"],
      ] as const) {
        sql.exec(
          "INSERT INTO posts(id,kind,channel_id,expires_at,publish_at,next_attempt,last_error) VALUES(?,?,?,0,0,0,?)",
          crypto.randomUUID(),
          kind,
          channelId,
          error,
        );
      }
      sql.exec(
        "UPDATE hollows SET cycles_used=cycle_capacity WHERE id='radius-1_2'",
      );
    });
    const home = await stub.officeHome(operator);
    const report = await stub.sharpenerDashboard(operator);
    expect(report.requests).toHaveLength(200);
    // Who asked is the sharpener's and the manager's to see, never a scheduler's.
    expect((await stub.schedulingView(as(organizerRole))).requests).toEqual([]);
    expect(report.stats.completed).toBe(4);
    expect(home?.sharpening).toEqual({
      completed: report.stats.completed,
      served: report.people.filter((p) => p.completed > 0).length,
      lowRings: report.stats.lowRings,
      requests: 201,
      failedPanels: 1,
    });
    expect(home?.sharpening?.served).toBe(2);
    expect(home?.sharpening?.lowRings).toBe(1);
    expect(JSON.stringify(home)).not.toContain("private");
  });

  it("does not reuse stale ring counts or a grant lost during the pool refresh", async () => {
    const stub = await setup();
    await runInDurableObject(stub, async (instance, { storage }) => {
      const pool = instance as unknown as {
        syncEquipment: () => Promise<void>;
      };
      const original = pool.syncEquipment;
      try {
        pool.syncEquipment = async () => {
          throw new Error("Pool unavailable");
        };
        expect((await instance.officeHome(admin))?.sharpening).toMatchObject({
          lowRings: null,
          completed: 0,
        });
        pool.syncEquipment = async () => {
          setModule(storage, "sharpening", false, admin.id, Date.now());
        };
        expect(await instance.officeHome(operator)).toBeNull();
        expect((await instance.officeHome(admin))?.sharpening).toBeUndefined();
      } finally {
        pool.syncEquipment = original;
      }
    });
  });

  it.skipIf(brokenMode)(
    "counts distinct visible assignments and offers held reviews only with a league",
    async () => {
      const stub = await setup();
      expect((await stub.officeHome(admin))?.server).toEqual({
        modulesOn: 3,
        unavailable: [],
        roles: 4,
        channels: 3,
        teams: { count: 0 },
        ice: { rinks: null },
      });
      const { teamId, rinks } = await runInDurableObject(
        stub,
        (_, { storage: { sql } }) => {
          sql.exec(
            "INSERT OR REPLACE INTO sp_settings (id,area,channel_id,drop_in_channel_id) VALUES(1, 'seattle', ?, ?)",
            channelId,
            nextId(),
          );
          const teamId = new Profiles(sql).saveTeam({ name: "First" });
          return {
            teamId,
            rinks: followedRinks(SEATTLE, spSettings(sql)).length,
          };
        },
      );
      expect((await stub.officeHome(admin))?.server).toMatchObject({
        channels: 4,
        ice: { rinks },
      });
      const source = LEAGUE_SOURCE_IDS.find((id) =>
        sourceCapabilities(id).includes("schedule"),
      );
      await stub.teamLeagueSourceSet(admin, {
        requestId: crypto.randomUUID(),
        teamId,
        source,
      });
      await runInDurableObject(stub, (_, { storage: { sql } }) => {
        sql.exec(`WITH RECURSIVE r(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM r WHERE n<203)
      INSERT INTO league_review(id,kind,subject,detail,created_at,updated_at,decision)
      SELECT n,CASE WHEN n=203 THEN 'penalties' ELSE 'edited' END,n,'{}',0,0,CASE WHEN n=202 THEN 'closed' END FROM r`);
      });
      const result = await stub.officeHome(manager);
      expect(result?.server).toEqual({
        modulesOn: 3,
        unavailable: [],
        roles: 4,
        channels: 3,
        teams: { count: 1, held: 201 },
      });
      expect(result?.registered).toBe(0);
    },
  );

  it.skipIf(!brokenMode)(
    "keeps the server and sharpening counts when optional modules or their tables fail",
    async () => {
      const stub = await setup();
      try {
        for (const enabled of [false, true]) {
          stubState.enabled = enabled;
          const home = await stub.officeHome(admin);
          expect(home?.server).toEqual({
            modulesOn: 3,
            unavailable: ["team", "stick-puck"],
            roles: 3,
            channels: 2,
          });
          expect(home?.sharpening?.completed).toBe(0);
        }
      } finally {
        stubState.enabled = false;
      }
    },
  );
});
