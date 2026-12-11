import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { checkedToday, leagueJobResponse } from "../src/team/league/jobs";
import { ianaZone } from "../src/team/league/zone";
import { teamModule } from "../src/team/module";
import { admin, namespace, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const LINK = "https://calendar.example.test/zone-private-token.ics";
const MANAGER_ROLE = "900000000000000001";
const manager = {
  id: "100000000000000555",
  name: "Manager",
  roles: [MANAGER_ROLE],
  permissions: "0",
};
let sequence = 0;
const requestId = () =>
  `00000000-0000-4000-8000-${String(++sequence + 7000).padStart(12, "0")}`;
const FETCHED = Date.UTC(2030, 0, 1, 12);
const ics = (summary: string, uid: string, hour: number) =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${uid}@example.test\r\nDTSTART:20300115T${String(hour).padStart(2, "0")}0000\r\nSUMMARY:${summary}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

/** Sets up a team with a saved calendar link and reads `body` as the calendar's next answer. */
async function setup(name: string) {
  const stub = workshop();
  const id = await runInDurableObject(stub, (_, state) =>
    new Profiles(state.storage.sql).saveTeam({ name }),
  );
  const saved = await stub.teamLeagueLinkSet(admin, {
    requestId: requestId(),
    teamId: id,
    url: LINK,
  });
  expect(saved).toEqual({ result: { host: "calendar.example.test" } });
  const read = (body: string) =>
    runInDurableObject(stub, (instance, state) => {
      const core = (instance as unknown as { leagueCore(): Core }).leagueCore();
      const sql = state.storage.sql;
      const link = sql
        .exec<{ league_ref: string }>(
          "SELECT league_ref FROM team_league_links WHERE team_id = ?",
          id,
        )
        .one();
      const jobId = `schedule-check:${id}:cal:${sequence++}`;
      sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, request_key, updated_at) VALUES (?, ?, 'schedule-check', ?, 0, 4, 'waiting', ?, 0)",
        jobId,
        id,
        JSON.stringify({
          provider: "ical",
          leagueRef: link.league_ref,
          seasonRef: "cal",
          leagueTeamRef: "team",
        }),
        jobId,
      );
      state.storage.transactionSync(() =>
        leagueJobResponse(
          core,
          "",
          {
            key: jobId,
            status: 200,
            body,
            fetchedAt: FETCHED,
            fromCache: false,
          },
          Math.floor(FETCHED / 1000),
        ),
      );
    });
  const games = () =>
    runInDurableObject(stub, (_, state) =>
      state.storage.sql
        .exec<{
          game_ref: string;
          local_time: string;
          starts_at: number;
          home: number | null;
        }>(
          "SELECT game_ref, local_time, starts_at, home FROM games WHERE team_id = ? ORDER BY game_ref",
          id,
        )
        .toArray(),
    );
  return { stub, id, read, games };
}

describe("calendar link: time zone", () => {
  it("accepts IANA zones and refuses everything else", () => {
    expect(ianaZone("America/New_York")).toBe("America/New_York");
    expect(ianaZone("UTC")).toBe("UTC");
    for (const bad of [
      "",
      "EST",
      "+01:00",
      "Mars/Base",
      "../x",
      5,
      null,
      "a/".repeat(40),
    ])
      expect(ianaZone(bad)).toBeNull();
  });

  it("refuses a manager who is not an administrator, and a zone that does not exist", async () => {
    const { stub, id } = await setup("Zone Owls");
    await runInDurableObject(stub, (_, state) =>
      state.storage.kv.put("settings", { managerRoleIds: [MANAGER_ROLE] }),
    );
    try {
      expect(
        await stub.teamLeagueZoneSet(manager, {
          requestId: requestId(),
          teamId: id,
          zone: "America/New_York",
        }),
      ).toEqual({ error: "Only a server administrator can change this." });
      expect(
        await stub.teamLeagueZoneSet(admin, {
          requestId: requestId(),
          teamId: id,
          zone: "Mars/Base",
        }),
      ).toEqual({ error: "Choose a time zone." });
      const links = await stub.teamLeagueLinks(admin);
      expect(links?.links.find((l) => l.teamId === id)?.zone).toBe(
        "America/Los_Angeles",
      );
      expect(await stub.teamLeagueSources(manager)).toMatchObject({
        links: null,
      });
    } finally {
      await runInDurableObject(stub, (_, state) =>
        state.storage.kv.delete("settings"),
      );
    }
  });

  it("refuses a team with no calendar link, and is safe to send twice", async () => {
    const { stub, id } = await setup("Zone Seals");
    const other = await runInDurableObject(stub, (_, state) =>
      new Profiles(state.storage.sql).saveTeam({ name: "No link" }),
    );
    expect(
      await stub.teamLeagueZoneSet(admin, {
        requestId: requestId(),
        teamId: other,
        zone: "America/New_York",
      }),
    ).toEqual({ error: "Team not found." });
    const first = {
      requestId: requestId(),
      teamId: id,
      zone: "Europe/Helsinki",
    };
    expect(await stub.teamLeagueZoneSet(admin, first)).toEqual({
      result: { zone: "Europe/Helsinki" },
    });
    expect(await stub.teamLeagueZoneSet(admin, first)).toEqual({
      result: { zone: "Europe/Helsinki" },
    });
  });

  it("re-times the calendar's games on the next read and never moves one edited by hand", async () => {
    const { stub, id, read, games } = await setup("Zone Pelicans");
    const body =
      ics("Zone Pelicans vs Otters", "one", 19) +
      ics("Zone Pelicans @ Herons", "two", 20).replace(
        /BEGIN:VCALENDAR\r\nVERSION:2.0\r\n/,
        "",
      );
    // Two events in one calendar.
    const calendar = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body
      .replaceAll("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n", "")
      .replaceAll("END:VCALENDAR\r\n", "")}END:VCALENDAR\r\n`;
    await read(calendar);
    const before = await games();
    expect(before).toHaveLength(2);
    expect(before.map((g) => g.local_time).sort()).toEqual(["19:00", "20:00"]);
    // A vs says nothing of home or away; an @ names the visitor.
    expect(before.map((g) => g.home).sort()).toEqual([0, null]);
    const held = before.find((g) => g.local_time === "20:00");
    await runInDurableObject(stub, (_, state) =>
      state.storage.sql.exec(
        "UPDATE games SET edited = '[\"time\"]' WHERE team_id = ? AND game_ref = ?",
        id,
        held?.game_ref,
      ),
    );
    expect(
      await stub.teamLeagueZoneSet(admin, {
        requestId: requestId(),
        teamId: id,
        zone: "America/New_York",
      }),
    ).toEqual({ result: { zone: "America/New_York" } });
    await read(calendar);
    const after = await games();
    const moved = after.find((g) => g.game_ref !== held?.game_ref);
    const old = before.find((g) => g.game_ref === moved?.game_ref);
    // Floating times are read in the link's zone: New York is three hours ahead of Los Angeles.
    expect((moved?.starts_at ?? 0) - (old?.starts_at ?? 0)).toBe(-3 * 3600);
    expect(moved?.local_time).toBe(old?.local_time);
    expect(after.find((g) => g.game_ref === held?.game_ref)).toEqual(held);
  });
});

describe("calendar link: the settings read", () => {
  it("offers the calendar, with hosts and zones, to an administrator of an allowed server only", async () => {
    const { stub, id } = await setup("Read Owls");
    const view = await stub.teamLeagueSources(admin);
    expect(view?.linkSource).toMatchObject({ id: "ical" });
    expect(view?.links).toContainEqual({
      teamId: id,
      host: "calendar.example.test",
      zone: "America/Los_Angeles",
      failure: null,
    });
    expect(JSON.stringify(view)).not.toContain("private-token");
    await runInDurableObject(stub, (_, state) =>
      state.storage.kv.put("settings", { managerRoleIds: [MANAGER_ROLE] }),
    );
    try {
      const seen = await stub.teamLeagueSources(manager);
      expect(seen?.links).toBeNull();
      expect(JSON.stringify(seen)).not.toContain("calendar.example.test");
    } finally {
      await runInDurableObject(stub, (_, state) =>
        state.storage.kv.delete("settings"),
      );
    }
  });

  it("hides the calendar from a server that is not allowed, and from a manager when no team uses it", async () => {
    const other = namespace().getByName("100000000000000777");
    await runInDurableObject(other, (_, state) => {
      state.storage.kv.put("settings", { managerRoleIds: [MANAGER_ROLE] });
    });
    const view = await other.teamLeagueSources(admin);
    expect(view?.linkSource).toBeNull();
    expect(view?.links).toBeNull();
  });
});

describe("checked today", () => {
  it("finds a job for a game id longer than a pattern may be", async () => {
    const stub = workshop();
    const gameId = `game-${"x".repeat(80)}`;
    const now = Date.UTC(2030, 0, 2, 12);
    await runInDurableObject(stub, (_, state) => {
      const sql = state.storage.sql;
      expect(checkedToday(sql, gameId, now)).toBe(false);
      const day = "2030-01-02";
      sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, 't', 'game-sheet', '{}', 0, 4, 'done', 0)",
        `game-sheet:${gameId}:again-${day}:summary`,
      );
      expect(checkedToday(sql, gameId, now)).toBe(true);
      expect(checkedToday(sql, `${gameId}y`, now)).toBe(false);
    });
  });
});
