import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { activeBackoff, runModuleStep } from "../src/core/delivery";
import type { Core } from "../src/core/module";
import {
  type Answer,
  type Answerer,
  answer,
  answerCounts,
  answerOf,
  requestReconfirm,
} from "../src/team/availability";
import { unmarkedLineup } from "../src/team/gameday";
import { gameCounts } from "../src/team/gameday-home";
import { moveDependents } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { noticeReady } from "../src/team/nudges";
import { saveTeamKind } from "../src/team/positions";
import type { Rank } from "../src/team/ranks";
import {
  ensureRoster,
  overMaximum,
  publishedSpot,
  publishRoster,
  readRoster,
} from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import { teamWake } from "../src/team/sweeps";
import {
  benchCount,
  moveIn,
  moveWaiter,
  rebalanceTeam,
  seated,
  seatOf,
  settleSeats,
  toWaitlist,
  waitingFor,
} from "../src/team/waitlist";
import {
  admin,
  guildId,
  namespace,
  nextId,
  sentText,
  teamsOff,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
// The alarm reads the clock, so a test that drives it sets the clock; every test starts on the real one.
afterEach(() => {
  vi.useRealTimers();
});

const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const GAME = NOW + 5 * 86400;
const roles = ["100000000000000031", "100000000000000032"];
const people = ["cap", "p1", "p2", "p3", "p4", "g1", "g2", "x"];
const accounts = new Map(
  people.map((id, n) => [id, `1000000000000009${n + 10}`]),
);

const ranks: Record<string, Rank> = { cap: "captain" };
const as = (personId: string): Answerer => ({
  personId,
  rank: () => ranks[personId] ?? "player",
  onTeam: () => true,
});
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};

type Ctx = { sql: SqlStorage; storage: DurableObjectStorage; core: Core };
/** Runs inside the server, in one transaction, as a request does. */
const inServer = <T>(run: (ctx: Ctx) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() =>
      run({
        sql: state.storage.sql,
        storage: state.storage,
        core: { storage: state.storage } as Core,
      }),
    ),
  );

/** Blue Team (and Red Team) with everyone on it by role, goalies g1 and g2, one game each in five days. */
const seed = (startsAt = GAME) =>
  inServer(({ sql, storage }) => {
    storage.kv.put("guild-id", guildId);
    for (const [id, name] of [
      ["blue", "Blue Team"],
      ["red", "Red Team"],
    ])
      sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('blue', ?, 'test', 0), ('red', ?, 'test', 0)",
      ...roles,
    );
    for (const id of people) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        id,
        String(people.indexOf(id) + 1),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        accounts.get(id),
        id,
        JSON.stringify(roles),
      );
      saveTeamKind(
        sql,
        id,
        "",
        id.startsWith("g") ? "goalie" : "skater",
        "ca",
        "test",
        0,
      );
    }
    for (const [id, team] of [
      ["gb", "blue"],
      ["gr", "red"],
    ])
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2026-12-14', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        id,
        team,
        startsAt,
        startsAt + 3600,
      );
  });

const say = (
  sql: SqlStorage,
  personId: string,
  status: Answer,
  now = NOW,
  gameId = "gb",
  note?: string,
) =>
  answer(sql, as(personId), now, {
    gameId,
    status,
    ...(note === undefined ? {} : { note }),
  });
const max = (
  sql: SqlStorage,
  patch: { max_skaters?: number | null; max_goalies?: number | null },
  team = "blue",
) => saveGameSettings(sql, team, patch);
const waiting = (sql: SqlStorage, gameId = "gb") =>
  waitingFor(sql, gameId).map((w) => `${w.personId}:${w.place}`);
const playing = (sql: SqlStorage, gameId = "gb") =>
  [...seated(sql, gameId)].sort();
const movedUpNotices = (sql: SqlStorage) =>
  sql
    .exec<{ id: string }>(
      "SELECT id FROM notices WHERE id LIKE '%:movedup:%' ORDER BY id",
    )
    .toArray()
    .map((row) => row.id);

describe("waitlist", () => {
  it("last spot: two concurrent Ins, one seated, one 1st", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 2 });
      say(sql, "p1", "in");
    });
    const results = await Promise.all(
      ["p2", "p3"].map((id) =>
        inServer(({ sql }) => say(sql, id, "in").waitlisted),
      ),
    );
    expect([...results].sort()).toEqual([1, null]);
    await inServer(({ sql }) => {
      const late = results[0] === 1 ? "p2" : "p3";
      const first = late === "p2" ? "p3" : "p2";
      expect(playing(sql)).toEqual(["p1", first].sort());
      expect(waiting(sql)).toEqual([`${late}:1`]);
      expect(benchCount(sql, "gb")).toEqual({
        skaters: { in: 2, max: 2 },
        goalies: { in: 0, max: null },
        waitlist: { skaters: 1, goalies: 0 },
      });
    });
  });

  it("duplicate In delivery keeps one place", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in");
      expect(say(sql, "p2", "in").waitlisted).toBe(1);
      expect(say(sql, "p3", "in").waitlisted).toBe(2);
    });
    const again = await inServer(({ sql }) => say(sql, "p2", "in", NOW + 60));
    expect(again).toMatchObject({ changed: false, waitlisted: 1 });
    await inServer(({ sql }) => {
      // In to In with a note keeps the place.
      expect(
        say(sql, "p2", "in", NOW + 90, "gb", "Bring pucks").waitlisted,
      ).toBe(1);
      expect(waiting(sql)).toEqual(["p2:1", "p3:2"]);
      expect(playing(sql)).toEqual(["p1"]);
    });
  });

  it("Out frees spot and moves 1st in, same transaction", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in");
      say(sql, "p2", "in");
      say(sql, "p3", "in");
    });
    const before = await inServer(
      ({ sql }) => answerOf(sql, "gb", "p2")?.version,
    );
    // A failure after the Out undoes the move up with it.
    await expect(
      inServer(({ sql }) => {
        say(sql, "p1", "out", NOW + 60);
        expect(playing(sql)).toEqual(["p2"]);
        throw new Error("after the write");
      }),
    ).rejects.toThrow("after the write");
    await inServer(({ sql }) => {
      expect(playing(sql)).toEqual(["p1"]);
      expect(waiting(sql)).toEqual(["p2:1", "p3:2"]);
      expect(movedUpNotices(sql)).toEqual([]);
    });
    await inServer(({ sql }) => {
      // A spot waited for is a wish of their own, so Changes only gets it too.
      sql.exec("UPDATE profiles SET reminders = 'essentials'");
      say(sql, "p1", "out", NOW + 60);
      expect(playing(sql)).toEqual(["p2"]);
      expect(waiting(sql)).toEqual(["p3:1"]);
      expect(answerOf(sql, "gb", "p2")).toMatchObject({
        status: "in",
        wait_seq: null,
        moved_up_at: NOW + 60,
        version: (before ?? 0) + 1,
      });
      expect(movedUpNotices(sql)).toEqual([
        `game:gb:movedup:${NOW + 60}:${accounts.get("p2")}`,
      ]);
      // Settling again changes nothing.
      expect(settleSeats(sql, "gb", NOW + 70)).toEqual([]);
    });
  });

  it("Maybe while being moved up", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in");
      say(sql, "p2", "in");
      say(sql, "p3", "in");
      say(sql, "p1", "out", NOW + 60);
      expect(playing(sql)).toEqual(["p2"]);
    });
    // p2 answers Maybe before the moved-up DM goes out: p3 moves up, p2's DM is dropped.
    await inServer(({ sql, core }) => {
      expect(say(sql, "p2", "maybe", NOW + 120).waitlisted).toBeNull();
      expect(answerOf(sql, "gb", "p2")).toMatchObject({
        wait_seq: null,
        moved_up_at: null,
      });
      expect(playing(sql)).toEqual(["p3"]);
      expect(waiting(sql)).toEqual([]);
      const [p2, p3] = [
        `game:gb:movedup:${NOW + 60}:${accounts.get("p2")}`,
        `game:gb:movedup:${NOW + 120}:${accounts.get("p3")}`,
      ];
      expect(movedUpNotices(sql)).toEqual([p2, p3]);
      expect(noticeReady(core, p2, (NOW + 130) * 1000)).toBe("drop");
      expect(noticeReady(core, p3, (NOW + 130) * 1000)).toBe("send");
      // A waiting player who says Maybe leaves the waitlist.
      say(sql, "p4", "in", NOW + 140);
      expect(waiting(sql)).toEqual(["p4:1"]);
      say(sql, "p4", "maybe", NOW + 150);
      expect(waiting(sql)).toEqual([]);
      expect(answerOf(sql, "gb", "p4")?.wait_seq).toBeNull();
    });
  });

  it("goalie and skater queues are separate", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1, max_goalies: 1 });
      for (const id of ["g1", "p1", "g2", "p2"]) say(sql, id, "in");
      expect(waiting(sql)).toEqual(["g2:1", "p2:1"]);
      expect(waitingFor(sql, "gb", { kind: "goalie" })).toEqual([
        { personId: "g2", kind: "goalie", position: "G", place: 1 },
      ]);
      expect(
        waitingFor(sql, "gb", { position: "S" }).map((w) => w.personId),
      ).toEqual(["p2"]);
      expect(
        waitingFor(sql, "gb", { position: "G" }).map((w) => w.personId),
      ).toEqual(["g2"]);
      expect(benchCount(sql, "gb")).toEqual({
        skaters: { in: 1, max: 1 },
        goalies: { in: 1, max: 1 },
        waitlist: { skaters: 1, goalies: 1 },
      });
      say(sql, "g1", "out", NOW + 60);
      expect(playing(sql)).toEqual(["g2", "p1"]);
      expect(waiting(sql)).toEqual(["p2:1"]);
    });
  });

  it("player who is a goalie on Blue, a skater on Red", async () => {
    await seed();
    await inServer(({ sql }) => {
      saveTeamKind(sql, "x", "blue", "goalie", "ca", "test", 0);
      saveTeamKind(sql, "x", "red", "skater", "ca", "test", 0);
      expect(seatOf(sql, "x", "blue")).toBe("goalie");
      expect(seatOf(sql, "x", "red")).toBe("skater");
      max(sql, { max_goalies: 1 }, "blue");
      max(sql, { max_skaters: 1 }, "red");
      say(sql, "g1", "in", NOW, "gb");
      say(sql, "p1", "in", NOW, "gr");
      say(sql, "x", "in", NOW, "gb");
      say(sql, "x", "in", NOW, "gr");
      expect(waitingFor(sql, "gb")).toEqual([
        { personId: "x", kind: "goalie", position: "G", place: 1 },
      ]);
      expect(waitingFor(sql, "gr")).toMatchObject([
        { personId: "x", kind: "skater", place: 1 },
      ]);
      // Blue has no skater maximum, Red no goalie maximum.
      say(sql, "p2", "in", NOW, "gb");
      say(sql, "g2", "in", NOW, "gr");
      expect(playing(sql, "gb")).toEqual(["g1", "p2"]);
      expect(playing(sql, "gr")).toEqual(["g2", "p1"]);
    });
  });

  it("after Lineup, the mover is published as a Spare", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 2 });
      for (const id of ["g1", "p1", "p2", "p3"]) say(sql, id, "in");
      expect(waiting(sql)).toEqual(["p3:1"]);
      const roster = ensureRoster(sql, "gb", "cap", NOW);
      publishRoster(sql, "gb", "cap", roster.revision, NOW);
      expect(publishedSpot(sql, "gb", "p3")).toBeNull();
      const publishes = readRoster(sql, "gb")?.publishes ?? 0;
      say(sql, "p1", "out", NOW + 60);
      expect(playing(sql)).toEqual(["g1", "p2", "p3"]);
      expect(publishedSpot(sql, "gb", "p3")?.slot).toMatch(/^S\d+$/);
      const after = readRoster(sql, "gb");
      expect(after?.publishes).toBe(publishes + 1);
      expect(after?.slots.find((s) => s.personId === "p3")).toMatchObject({
        source: "auto",
        locked: false,
      });
      expect(after?.slots.some((s) => /^UN/.test(s.slot))).toBe(false);
    });
  });

  it("lowering the max moves nobody out", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 3 });
      for (const id of ["p1", "p2", "p3"]) say(sql, id, "in");
      max(sql, { max_skaters: 1 });
      expect(rebalanceTeam(sql, "blue", NOW + 10)).toEqual([]);
      expect(playing(sql)).toEqual(["p1", "p2", "p3"]);
      expect(benchCount(sql, "gb").skaters).toEqual({ in: 3, max: 1 });
      // A new In waits; an Out while over the maximum moves nobody up.
      say(sql, "p4", "in", NOW + 20);
      say(sql, "p1", "out", NOW + 30);
      expect(playing(sql)).toEqual(["p2", "p3"]);
      expect(waiting(sql)).toEqual(["p4:1"]);
      // Captain controls: To waitlist only while over, first place; Move up; Move in.
      expect(fails(() => toWaitlist(sql, as("p2"), "gb", "p3", NOW))).toBe(
        "Captains and Alternates only",
      );
      const seq = answerOf(sql, "gb", "p3")?.version ?? 0;
      toWaitlist(sql, as("cap"), "gb", "p3", NOW + 40);
      expect(answerOf(sql, "gb", "p3")?.version).toBe(seq + 1);
      expect(waiting(sql)).toEqual(["p3:1", "p4:2"]);
      expect(fails(() => toWaitlist(sql, as("cap"), "gb", "p2", NOW))).toBe(
        "Skaters are not over the maximum.",
      );
      moveWaiter(sql, as("cap"), "gb", "p4", -1, NOW + 45);
      expect(waiting(sql)).toEqual(["p4:1", "p3:2"]);
      moveWaiter(sql, as("cap"), "gb", "p4", -1, NOW + 45);
      expect(waiting(sql)).toEqual(["p4:1", "p3:2"]);
      moveIn(sql, as("cap"), "gb", "p3", NOW + 50);
      expect(playing(sql)).toEqual(["p2", "p3"]);
      expect(waiting(sql)).toEqual(["p4:1"]);
      // Raising the maximum moves the waiting player up.
      max(sql, { max_skaters: 3 });
      expect(rebalanceTeam(sql, "blue", NOW + 60)).toEqual([
        { personId: "p4", kind: "skater", spare: false },
      ]);
      expect(waiting(sql)).toEqual([]);
    });
  });

  it("answers closed: no moves", async () => {
    await seed();
    const after = GAME + 60;
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in");
      say(sql, "p2", "in");
      max(sql, { max_skaters: null });
      expect(settleSeats(sql, "gb", after)).toEqual([]);
      expect(rebalanceTeam(sql, "blue", after)).toEqual([]);
      expect(fails(() => moveIn(sql, as("cap"), "gb", "p2", after))).toBe(
        "Answers closed",
      );
      expect(waiting(sql)).toEqual(["p2:1"]);
      expect(movedUpNotices(sql)).toEqual([]);
    });
  });
});

describe("over the maximum", () => {
  const slotOf = (
    roster: { slots: { slot: string; personId: string | null }[] },
    personId: string,
  ) => roster.slots.find((s) => s.personId === personId)?.slot;

  it("a team with only the old Maximum keeps its warning, and nobody waits", async () => {
    await seed();
    await inServer(({ sql }) => {
      saveGameSettings(sql, "blue", { min_dressed: 1, max_dressed: 2 });
      say(sql, "p1", "in", NOW);
      say(sql, "p2", "in", NOW + 1);
      say(sql, "p3", "in", NOW + 2);
      say(sql, "g1", "in", NOW + 3);
      expect(waiting(sql)).toEqual([]);
      expect(benchCount(sql, "gb").skaters.max).toBeNull();
      const roster = ensureRoster(sql, "gb", "cap", NOW + 10);
      expect(overMaximum(sql, roster)).toEqual({
        limit: 2,
        over: 2,
        suggested: [slotOf(roster, "g1"), slotOf(roster, "p3")],
      });
    });
  });

  it("N too many comes with N suggestions", async () => {
    await seed();
    await inServer(({ sql }) => {
      say(sql, "p1", "in", NOW);
      say(sql, "p2", "in", NOW + 1);
      const roster = ensureRoster(sql, "gb", "cap", NOW + 10);
      max(sql, { max_skaters: 1 });
      // Seated Ins with no slot in this lineup.
      for (const id of ["p3", "p4"])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('gb', ?, 'in', 'card', ?, 0, 0)",
          id,
          id,
        );
      expect(benchCount(sql, "gb").skaters.in).toBe(4);
      expect(overMaximum(sql, roster)).toEqual({
        limit: 1,
        over: 1,
        suggested: [slotOf(roster, "p2")],
      });
    });
  });
});

describe("maximum saved", () => {
  const on = () =>
    runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      });
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      });
    });
  const send = async (body: Record<string, unknown>) => {
    const outcome = await workshop().submitTeam(admin, {
      requestId: crypto.randomUUID(),
      ...body,
    });
    return "error" in outcome ? outcome.error : "";
  };
  const defaults = async (messages: Record<string, unknown>) => {
    const outcome = await workshop().submitSettings(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings-section",
      section: "teams",
      values: { messages },
    });
    return "error" in outcome ? outcome.error : "";
  };

  it("raising or clearing a maximum moves waiters in as it saves; lowering moves nobody", async () => {
    // The server saves at its own clock: the game is days after it.
    await workshop().bootstrap(guildId);
    await seed(Math.floor(Date.now() / 1000) + 5 * 86400);
    await on();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in", NOW);
      say(sql, "p2", "in", NOW + 1);
      say(sql, "p3", "in", NOW + 2);
      expect(waiting(sql)).toEqual(["p2:1", "p3:2"]);
    });
    expect(
      await send({
        action: "settings-team",
        teamId: "blue",
        patch: { max_skaters: 2 },
      }),
    ).toBe("");
    await inServer(({ sql }) => {
      expect(waiting(sql)).toEqual(["p3:1"]);
      expect(movedUpNotices(sql)).toHaveLength(1);
    });
    expect(
      await send({
        action: "settings-team",
        teamId: "blue",
        useDefaults: true,
      }),
    ).toBe("");
    await inServer(({ sql }) => {
      expect(waiting(sql)).toEqual([]);
      expect(playing(sql)).toEqual(["p1", "p2", "p3"]);
    });
    // The server's default maximum: lowering keeps everyone, raising moves the waiter in.
    expect(await defaults({ max_skaters: 1 })).toBe("");
    await inServer(({ sql }) => {
      expect(playing(sql)).toEqual(["p1", "p2", "p3"]);
      say(sql, "p4", "in", NOW + 3);
      expect(waiting(sql)).toEqual(["p4:1"]);
    });
    expect(await defaults({ max_skaters: 4 })).toBe("");
    await inServer(({ sql }) => {
      expect(waiting(sql)).toEqual([]);
      expect(playing(sql)).toEqual(["p1", "p2", "p3", "p4"]);
    });
  });

  it("a default maximum saved while paused moves nobody until the server resumes; with Teams off it does not save", async () => {
    const operator = "100000000000000900";
    await workshop().bootstrap(guildId);
    await namespace().getByName("member-directory").reportSummary(guildId, {});
    await seed(Math.floor(Date.now() / 1000) + 5 * 86400);
    await on();
    expect(await defaults({ max_skaters: 1 })).toBe("");
    await inServer(({ sql }) => {
      say(sql, "p1", "in", NOW);
      say(sql, "p2", "in", NOW + 1);
      expect(waiting(sql)).toEqual(["p2:1"]);
    });
    const revisions = () =>
      inServer(({ sql }) =>
        sql
          .exec<{ revision: number }>(
            "SELECT revision FROM posts WHERE module = 'team' ORDER BY id",
          )
          .toArray(),
      );
    const cards = await revisions();
    await workshop().platformSuspend(true, operator);
    // A manager may still save settings while paused; nobody moves and nothing is queued.
    expect(await defaults({ max_skaters: 2 })).toBe("");
    await inServer(({ sql }) => {
      expect(waiting(sql)).toEqual(["p2:1"]);
      expect(movedUpNotices(sql)).toEqual([]);
    });
    expect(await revisions()).toEqual(cards);
    await workshop().platformSuspend(false, operator);
    await inServer(({ sql }) => {
      expect(waiting(sql)).toEqual([]);
      expect(playing(sql)).toEqual(["p1", "p2"]);
      expect(movedUpNotices(sql)).toHaveLength(1);
      expect(rebalanceTeam(sql, "blue", Math.floor(Date.now() / 1000))).toEqual(
        [],
      );
    });
    // Teams off: the maximum is not saved, so nobody moves when it comes back on.
    await inServer(({ sql }) => say(sql, "p3", "in", NOW + 2));
    await teamsOff();
    expect(await defaults({ max_skaters: 3 })).not.toBe("");
    await on();
    await inServer(({ sql }) => {
      expect(waiting(sql)).toEqual(["p3:1"]);
      expect(movedUpNotices(sql)).toHaveLength(1);
    });
  });
});

describe("team sweep wake", () => {
  const schedule = () =>
    runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
  const alarm = () =>
    runInDurableObject(workshop(), (_, state) => state.storage.getAlarm());

  it("an overdue step runs now; only a sweep that threw waits for its backoff", async () => {
    // schedule() reads the server's clock, set here; the step ran out ten seconds before it.
    const now = Date.UTC(2030, 0, 1, 17) / 1000;
    vi.setSystemTime(now * 1000);
    // Six days off: who will come is first counted five days before a game.
    await seed(now + 6 * 86400);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      });
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      });
      // Today's count of who came is done, so its next one is tomorrow's.
      state.storage.kv.put("who-comes:night", {
        date: "2030-01-01",
        after: null,
      });
    });
    // With no ask, the server's other wakes come later than anything the sweep asks for below.
    await schedule();
    const other = (await alarm()) ?? Number.POSITIVE_INFINITY;
    expect(other).toBeGreaterThan(now * 1000 + 100);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES ('a1', 'gb', 'skater', NULL, 'order', 'asking', 'cap', ?)",
        now - 3600,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('a1', 'x', 1, 'asked', ?, ?)",
        now - 3600,
        now - 10,
      );
    });
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        teamWake(state.storage.sql),
      ),
    ).toBe(now - 10);
    await schedule();
    // Overdue: as soon as the server may run, not at the step's past end.
    expect(await alarm()).toBe(now * 1000 + 100);
    expectLogs("module_tick_failed");
    const until = await runInDurableObject(workshop(), async (_, state) => {
      await runModuleStep(state.storage, "team", "sweeps", async () => {
        throw new Error("sweep failed");
      });
      return activeBackoff(state.storage, "team", "sweeps")?.until;
    });
    expect(until).toBeGreaterThan(now * 1000 + 100);
    expect(until).toBeLessThan(other);
    await schedule();
    expect(await alarm()).toBe(until);
  });
});

describe("moved-up DM", () => {
  const calls: { url: string; body: string }[] = [];
  const schedule = () =>
    runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );

  it("restart after commit sends the moved-up DM once", async () => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    const now = Math.floor(Date.now() / 1000);
    await seed(now + 5 * 86400);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      }),
    );
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in", now);
      say(sql, "p2", "in", now);
      say(sql, "p1", "out", now + 1);
    });
    await evictDurableObject(workshop());
    // The same Out delivered again after the restart, and the seats settled again.
    await inServer(({ sql }) => {
      expect(say(sql, "p1", "out", now + 2).changed).toBe(false);
      expect(settleSeats(sql, "gb", now + 2)).toEqual([]);
      expect(movedUpNotices(sql)).toHaveLength(1);
    });
    calls.length = 0;
    outbound.mockImplementation(async (url, init) => {
      calls.push({ url: String(url), body: sentText(init?.body) });
      return Response.json({ id: nextId() });
    });
    await schedule();
    await runDurableObjectAlarm(workshop());
    await evictDurableObject(workshop());
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    const sent = calls.filter(
      (c) => c.url.endsWith("/messages") && c.body.includes("a spot opened"),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toContain("You are in");
    await inServer(({ sql }) => expect(movedUpNotices(sql)).toEqual([]));
  });

  it("a move up at 11 PM for a 7 AM game is told that night", async () => {
    vi.setSystemTime(new Date("2030-01-02T07:00:00Z"));
    const now = Math.floor(Date.now() / 1000);
    await seed(now + 8 * 3600);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      }),
    );
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in", now);
      say(sql, "p2", "in", now);
      say(sql, "p1", "out", now + 1);
    });
    calls.length = 0;
    outbound.mockImplementation(async (url, init) => {
      calls.push({ url: String(url), body: sentText(init?.body) });
      return Response.json({ id: nextId() });
    });
    await schedule();
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(
      calls.filter(
        (c) => c.url.endsWith("/messages") && c.body.includes("a spot opened"),
      ),
    ).toHaveLength(1);
  });

  it("after a date change: a reconfirming player keeps the seat, a reconfirming waiter is not moved up", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 2 });
      say(sql, "p1", "in");
      say(sql, "p2", "in");
      say(sql, "p3", "in");
      sql.exec(
        "UPDATE availability SET reconfirm = 1 WHERE game_id = 'gb' AND person_id IN ('p1', 'p3')",
      );
      expect(playing(sql)).toEqual(["p2"]);
      expect(benchCount(sql, "gb").skaters.in).toBe(2);
      say(sql, "p2", "out", NOW + 60);
      // The waiter has not reconfirmed the new date: nobody moves up, nobody is told.
      expect(waiting(sql)).toEqual(["p3:1"]);
      expect(movedUpNotices(sql)).toEqual([]);
    });
  });

  /** Blue's game is full (p1, p2) with p3 1st, then its date changes. */
  const fullThenMoved = (sql: SqlStorage) => {
    max(sql, { max_skaters: 2 });
    say(sql, "p1", "in");
    say(sql, "p2", "in");
    say(sql, "p3", "in");
    requestReconfirm(sql, "gb");
  };

  it("a date change keeps a full game full: nobody moves in, the waiter keeps 1st", async () => {
    await seed();
    await inServer(({ sql }) => {
      fullThenMoved(sql);
      expect(benchCount(sql, "gb")).toMatchObject({
        skaters: { in: 2, max: 2 },
        waitlist: { skaters: 1 },
      });
      expect(settleSeats(sql, "gb", NOW + 60)).toEqual([]);
      expect(waiting(sql)).toEqual(["p3:1"]);
      expect(movedUpNotices(sql)).toEqual([]);
    });
  });

  it("Still in keeps the seat: no waitlist place, one new version", async () => {
    await seed();
    await inServer(({ sql }) => {
      fullThenMoved(sql);
      const version = answerOf(sql, "gb", "p1")?.version ?? -1;
      expect(say(sql, "p1", "in", NOW + 60).waitlisted).toBeNull();
      expect(say(sql, "p1", "in", NOW + 61).changed).toBe(false);
      expect(answerOf(sql, "gb", "p1")).toMatchObject({
        version: version + 1,
        reconfirm: 0,
        wait_seq: null,
      });
      expect(benchCount(sql, "gb").skaters.in).toBe(2);
      expect(waiting(sql)).toEqual(["p3:1"]);
    });
  });

  it("a reconfirming player who answers Out lets the first waiter in, once", async () => {
    await seed();
    await inServer(({ sql }) => {
      fullThenMoved(sql);
      expect(say(sql, "p3", "in", NOW + 60).waitlisted).toBe(1);
      say(sql, "p1", "out", NOW + 70);
      expect(waiting(sql)).toEqual([]);
      expect(benchCount(sql, "gb").skaters.in).toBe(2);
      expect(settleSeats(sql, "gb", NOW + 80)).toEqual([]);
      expect(movedUpNotices(sql)).toHaveLength(1);
    });
  });

  it("the lineup leaves reconfirming players out; the seat count and the over-maximum warning keep them", async () => {
    await seed();
    await inServer(({ sql }) => {
      say(sql, "p1", "in", NOW);
      say(sql, "p2", "in", NOW + 1);
      say(sql, "p3", "in", NOW + 2);
      const roster = ensureRoster(sql, "gb", "cap", NOW + 10);
      max(sql, { max_skaters: 2 });
      requestReconfirm(sql, "gb");
      say(sql, "p2", "in", NOW + 60);
      expect(playing(sql)).toEqual(["p2"]);
      expect(benchCount(sql, "gb").skaters.in).toBe(3);
      expect(overMaximum(sql, roster)).toEqual({
        limit: 2,
        over: 1,
        suggested: [roster.slots.find((s) => s.personId === "p3")?.slot],
      });
    });
  });
});

describe("a waiting player is not In", () => {
  it("every In count, All Showed and the lineup leave the waiter out", async () => {
    await seed();
    await inServer(({ sql }) => {
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in", NOW);
      say(sql, "p2", "in", NOW + 1);
      expect(waiting(sql)).toEqual(["p2:1"]);
      // The card, manage header and below-minimum alert read this count.
      expect(answerCounts(sql, "gb")).toEqual({ in: 1, maybe: 0, out: 0 });
      // Game Day's chips.
      expect(gameCounts(sql, "gb", "blue").in).toBe(1);
      // All Showed with no lineup built yet.
      expect(unmarkedLineup(sql, "gb")).toEqual(["p1"]);
      // The lineup builder never dresses the waiter.
      const roster = ensureRoster(sql, "gb", "cap", NOW + 10);
      const dressed = roster.slots.flatMap((slot) =>
        slot.personId ? [slot.personId] : [],
      );
      expect(dressed).toContain("p1");
      expect(dressed).not.toContain("p2");
    });
  });
});

describe("a merge settles the surviving game", () => {
  const twin = (sql: SqlStorage) =>
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       SELECT 'gb2', team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, 0, 0 FROM games WHERE id = 'gb'`,
    );

  it("moves a waiting player in once, and a repeat adds no second notice", async () => {
    await seed();
    await inServer(({ sql }) => {
      twin(sql);
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in");
      say(sql, "p2", "in");
      say(sql, "p1", "out", NOW + 60, "gb2");
      expect(waiting(sql)).toEqual(["p2:1"]);
      moveDependents(sql, "gb2", "gb", NOW + 120);
      expect(playing(sql)).toEqual(["p2"]);
      expect(waiting(sql)).toEqual([]);
      const notices = [`game:gb:movedup:${NOW + 120}:${accounts.get("p2")}`];
      expect(movedUpNotices(sql)).toEqual(notices);
      moveDependents(sql, "gb2", "gb", NOW + 180);
      expect(movedUpNotices(sql)).toEqual(notices);
    });
  });

  it("numbers the waiting players again so no two share a place", async () => {
    await seed();
    await inServer(({ sql }) => {
      twin(sql);
      max(sql, { max_skaters: 1 });
      say(sql, "p1", "in");
      say(sql, "p2", "in");
      say(sql, "p3", "in", NOW + 10, "gb2");
      say(sql, "p4", "in", NOW + 20, "gb2");
      const seqs = () =>
        sql
          .exec<{ wait_seq: number }>(
            "SELECT wait_seq FROM availability WHERE game_id = 'gb' AND wait_seq IS NOT NULL ORDER BY wait_seq",
          )
          .toArray()
          .map((row) => row.wait_seq);
      moveDependents(sql, "gb2", "gb", NOW + 120);
      expect(seqs()).toEqual([1, 2]);
      expect(waiting(sql).length).toBe(2);
    });
  });

  it("points an ask on the absorbed game at the surviving game", async () => {
    await seed();
    await inServer(({ sql }) => {
      twin(sql);
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES ('a1', 'gb2', 'skater', NULL, 'order', 'asking', 'cap', ?)",
        NOW,
      );
      moveDependents(sql, "gb2", "gb", NOW + 60);
      expect(
        sql.exec("SELECT game_id FROM sub_asks WHERE id = 'a1'").toArray(),
      ).toEqual([{ game_id: "gb" }]);
    });
  });

  it("runs with the ask tables absent", async () => {
    await seed();
    await inServer(({ sql }) => {
      twin(sql);
      sql.exec("DROP TABLE sub_ask_people");
      sql.exec("DROP TABLE sub_asks");
      expect(() => moveDependents(sql, "gb2", "gb", NOW + 60)).not.toThrow();
    });
  });
});
