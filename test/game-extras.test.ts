import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const now = Date.parse("2030-01-01T12:00Z") / 1000;
const zone = "America/Los_Angeles";
const blue = "100000000000000031";
const red = "100000000000000032";
const captain = "100000000000000041";
const alternate = "100000000000000042";
const manager = "100000000000000043";
const actor = (id: string, name: string, ...roles: string[]): Actor => ({
  id: `1000000000000002${id}`,
  name,
  roles,
  permissions: "0",
});
const people = {
  cap: actor("01", "Kim", blue, captain),
  alt: actor("02", "Sam", blue, alternate),
  player: actor("03", "Bo", blue),
  both: actor("04", "Lee", blue, red),
  rival: actor("05", "Kim", red, captain),
  mgr: actor("06", "Pat", manager),
  sub: actor("07", "Alex"),
};
const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => run(state.storage.sql, state.storage)),
  );

beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await inServer((sql, storage) => {
    for (const [team, name, role] of [
      ["t1", "Blue", blue],
      ["t2", "Red", red],
    ] as const) {
      sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", team, name);
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    }
    for (const [id, who] of Object.entries(people)) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, '00')",
        id,
        who.name,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        id,
        JSON.stringify(who.roles),
      );
    }
    for (const [id, team, start] of [
      ["g1", "t1", now + 3600],
      ["g2", "t2", now + 3600],
      ["g3", "t1", now + 86400],
    ] as const)
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, note, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '2030-01-01', '05:00', 'Wolves', 'Private game note', 'manual', 0, 0)`,
        id,
        team,
        start,
        start + 3600,
        zone,
      );
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      timeZone: zone,
      captainRoleId: captain,
      alternateRoleId: alternate,
      managerRoleIds: [manager],
    });
    storage.kv.put("guild-id", guildId);
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
});

const gathering = (patch: object = {}) => ({
  requestId: crypto.randomUUID(),
  action: "event-add",
  team: "t1",
  title: "Drinks",
  date: "2030-01-01",
  start: "19:00",
  end: "21:00",
  place: "Private booth",
  ...patch,
});
const reply = (eventId: string, answer = "in") => ({
  action: "event-answer",
  eventId,
  requestId: crypto.randomUUID(),
  answer,
});
const write = (who: Actor, input: Record<string, unknown>) =>
  workshop().gamedayEventAction(who, input);
const answer = (who: Actor, input: Record<string, unknown>) =>
  workshop().playerAction(who, input);
const events = (who: Actor, team = "t1") =>
  workshop().gamedayEvents(who, { team, from: now, to: now + 4 * 86400 });

describe("current access to team events", () => {
  it("refuses archived teams even with a seated rank and on replay", async () => {
    const body = gathering();
    const called = reply(body.requestId);
    const created = await write(people.alt, body);
    const answered = await answer(people.player, called);
    expect(created).toHaveProperty("result.saved", true);
    expect(answered).toHaveProperty("result.counts.in", 1);
    await evictDurableObject(workshop());
    expect(await write(people.alt, body)).toEqual(created);
    expect(await answer(people.player, called)).toEqual(answered);
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at = 0 WHERE id = 't1'");
    });
    for (const who of [people.cap, people.alt, people.mgr]) {
      expect(await events(who)).toMatchObject({
        code: "not-captain",
        view: null,
      });
      expect(await workshop().gamedayGame(who, "g1", null)).toMatchObject({
        code: "not-captain",
        game: null,
      });
      expect(await write(who, body)).toMatchObject({ code: "not-captain" });
    }
    expect(await answer(people.player, called)).toEqual({
      error: "Event not found.",
    });
    expect((await workshop().gamedayToday(people.alt)).view).toBeNull();
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at = NULL WHERE id = 't1'");
    });
    expect(await write(people.alt, body)).toEqual(created);
    expect(await answer(people.player, called)).toEqual(answered);
  });

  it("separates a former alternate's management grant from their personal reply", async () => {
    const body = gathering();
    const alt = people.alt;
    await write(alt, body);
    const called = reply(body.requestId);
    const personal = await answer(alt, called);
    expect(personal).toHaveProperty("result.counts.in", 1);
    const downgraded = { ...alt, roles: [blue] };
    expect(await write(downgraded, body)).toMatchObject({
      code: "not-captain",
    });
    expect(await answer(downgraded, called)).toEqual(personal);
    await inServer((sql) => {
      sql.exec("DELETE FROM team_roles WHERE team_id = 't1'");
    });
    expect(await write(alt, body)).toMatchObject({ code: "not-captain" });
    expect(await answer(alt, called)).toEqual({ error: "Event not found." });
    expect(await events(people.mgr)).toHaveProperty(
      "view.events.0.counts.in",
      0,
    );
    expect(await answer(people.mgr, called)).toEqual({
      error: "Event not found.",
    });
    expect(
      await inServer(
        (sql) => sql.exec("SELECT COUNT(*) n FROM team_events").one().n,
      ),
    ).toBe(1);
  });
});
