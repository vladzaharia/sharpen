import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Actor } from "../src/settings";
import { playerGameExtras } from "../src/team/game-extras";
import { deleteGame, type GameRow } from "../src/team/games";
import { moveDependents, takeRinkField } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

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

const edit = (eventId: string, expectedVersion: number, patch: object) => ({
  requestId: crypto.randomUUID(),
  team: "t1",
  action: "event-edit",
  eventId,
  expectedVersion,
  ...patch,
});
const detail = (who: Actor, id = "g1") =>
  workshop().player(who, "game", { id });
const home = (who: Actor) => workshop().player(who, "home");
const schedule = (who: Actor, day = "2030-01-01") =>
  workshop().player(who, "schedule", { from: day, to: day, types: "event" });
const snapshot = (who: Actor, id = "g1", since: number | null = null) =>
  workshop().gamedayGame(who, id, since);
const revision = (id = "g1") =>
  inServer(
    (sql) =>
      sql
        .exec<{ gameday_revision: number }>(
          "SELECT gameday_revision FROM games WHERE id = ?",
          id,
        )
        .one().gameday_revision,
  );

describe("gatherings attached to one game", () => {
  it("shares one overnight event across both apps, with a separate answer on the other team", async () => {
    const body = gathering({
      gameId: "g1",
      start: "23:45",
      end: "00:45",
      endDate: "2030-01-02",
    });
    const original = await revision();
    const results = await Promise.all([
      write(people.cap, body),
      write(people.cap, body),
    ]);
    expect(results[1]).toEqual(results[0]);
    const event = {
      id: body.requestId,
      teamId: "t1",
      gameId: "g1",
      startsAt: Date.parse("2030-01-02T07:45Z") / 1000,
      endsAt: Date.parse("2030-01-02T08:45Z") / 1000,
      game: {
        id: "g1",
        kind: "game",
        status: "scheduled",
        opponent: "Wolves",
        startsAt: now + 3600,
        linkedStartsAt: now + 3600,
        timeZone: zone,
      },
    };
    expect(results[0]).toMatchObject({ result: { current: event } });
    expect(await revision()).toBe(original + 1);
    expect(await snapshot(people.alt, "g1", original)).toMatchObject({
      game: { events: [event] },
    });
    expect(await workshop().gamedayHome(people.cap, "t1")).toMatchObject({
      view: { today: { events: [event] } },
    });
    const twin = gathering({ team: "t2", gameId: "g2", place: "Red lobby" });
    expect(await write(people.mgr, twin)).toHaveProperty("result.saved", true);
    await answer(people.both, reply(body.requestId, "out"));
    await answer(people.both, reply(twin.requestId, "maybe"));
    const mine = {
      ...event,
      teamName: "Blue",
      myAnswer: "out",
      myAnswerVersion: 0,
      counts: { in: 0, out: 1, maybe: 0 },
    };
    expect(await detail(people.both)).toMatchObject({
      hero: { events: [mine] },
    });
    expect(await detail(people.both, "g2")).toMatchObject({
      hero: {
        events: [{ id: twin.requestId, myAnswer: "maybe", teamName: "Red" }],
      },
    });
    expect(await home(people.player)).toMatchObject({
      hero: { events: [{ ...event, myAnswer: null }] },
      stream: [
        { kind: "unanswered", game: { id: "g3" } },
        { kind: "event", event: { id: body.requestId } },
      ],
    });
    for (const day of ["2030-01-01", "2030-01-02"])
      expect(await schedule(people.player, day)).toMatchObject({
        items: [{ type: "event", event }],
      });
    expect(JSON.stringify(await detail(people.player))).not.toMatch(
      /Private game note|Red lobby|1000000000000002/,
    );
    expect(await detail(people.player, "g2")).toBeNull();
    expect(await write(people.cap, gathering({ gameId: "g2" }))).toMatchObject({
      code: "unknown-game",
    });
    expect(await write(people.mgr, gathering({ gameId: "g2" }))).toMatchObject({
      code: "unknown-game",
    });
    expect(await answer(people.player, reply(twin.requestId))).toEqual({
      error: "Event not found.",
    });
    expect(
      await inServer(
        (sql) => sql.exec("SELECT COUNT(*) n FROM availability").one().n,
      ),
    ).toBe(0);
  });

  it("links, switches and detaches without losing answers or the gathering's clock", async () => {
    const body = gathering();
    const id = body.requestId;
    expect(await write(people.alt, body)).toMatchObject({
      result: { current: { gameId: null, game: null } },
    });
    await answer(people.player, reply(id));
    const linked = await write(people.cap, edit(id, 1, { gameId: "g1" }));
    expect(linked).toMatchObject({
      result: { current: { gameId: "g1", version: 2 } },
    });
    const left = await revision();
    const right = await revision("g3");
    expect(
      await write(people.alt, edit(id, 1, { gameId: "g3" })),
    ).toMatchObject({
      result: { conflict: { current: { gameId: "g1", version: 2 } } },
    });
    expect(
      await write(people.mgr, edit(id, 2, { gameId: "g3" })),
    ).toMatchObject({ result: { current: { gameId: "g3", version: 3 } } });
    expect(await revision()).toBe(left + 1);
    expect(await revision("g3")).toBe(right + 1);
    expect(await detail(people.player)).toMatchObject({ hero: { events: [] } });
    expect(await detail(people.player, "g3")).toMatchObject({
      hero: { events: [{ id, myAnswer: "in" }] },
    });
    expect(
      await write(people.alt, edit(id, 3, { gameId: null })),
    ).toMatchObject({ result: { current: { game: null, gameId: null } } });
    expect(await schedule(people.player)).toMatchObject({
      items: [{ event: { id, myAnswer: "in", game: null } }],
    });
    expect(await detail(people.player, "g3")).toMatchObject({
      hero: { events: [] },
    });
  });

  it("keeps the gathering independent of a moved, postponed or cancelled game until explicitly reviewed", async () => {
    const body = gathering({ gameId: "g1" });
    const id = body.requestId;
    await write(people.cap, body);
    await answer(people.player, reply(id));
    const shifted = now + 2 * 86400;
    await inServer((sql) => {
      const before = sql
        .exec<GameRow>("SELECT * FROM games WHERE id = 'g1'")
        .one();
      takeRinkField(sql, before, "time", shifted, now, "rink");
    });
    for (const [version, patch] of [
      [1, { place: "Cafe" }],
      [2, { gameId: "g1", title: "Food" }],
    ] as const)
      expect(await write(people.alt, edit(id, version, patch))).toMatchObject({
        result: {
          current: { game: { startsAt: shifted, linkedStartsAt: now + 3600 } },
        },
      });
    for (const status of ["postponed", "cancelled", "final"]) {
      await inServer((sql) => {
        sql.exec("UPDATE games SET status = ? WHERE id = 'g1'", status);
      });
      expect(await detail(people.player)).toMatchObject({
        hero: {
          events: [
            {
              id,
              myAnswer: "in",
              cancelled: false,
              canAnswer: true,
              startsAt: Date.parse("2030-01-02T03:00Z") / 1000,
              game: { status, startsAt: shifted, linkedStartsAt: now + 3600 },
            },
          ],
        },
      });
    }
    expect(
      await write(people.cap, edit(id, 3, { confirmGameStartsAt: now + 3600 })),
    ).toMatchObject({ code: "bad-input" });
    expect(
      await write(people.cap, edit(id, 3, { confirmGameStartsAt: shifted })),
    ).toMatchObject({
      result: { current: { version: 4, game: { linkedStartsAt: shifted } } },
    });
    expect(
      await write(people.cap, edit(id, 4, { action: "event-cancel" })),
    ).toHaveProperty("result.saved", true);
    expect(await detail(people.player)).toMatchObject({
      hero: { events: [{ cancelled: true, myAnswer: null, canAnswer: false }] },
    });
    expect(await answer(people.player, reply(id))).toHaveProperty("error");
  });

  it("rejects invalid end dates and skipped or repeated times before creating anything", async () => {
    for (const [date, endDate, end] of [
      ["2030-03-09", "2030-03-10", "02:30"],
      ["2030-11-02", "2030-11-03", "01:30"],
      ["2030-02-28", "2030-02-29", "03:00"],
      ["2030-01-01", "2030-01-01", "00:45"],
      ["2030-01-01", null, "00:45"],
    ])
      expect(
        await write(
          people.alt,
          gathering({ date, start: "23:45", endDate, end, gameId: "g1" }),
        ),
      ).toMatchObject({ code: "bad-input" });
    expect(await revision()).toBe(0);
    expect(await events(people.cap)).toMatchObject({ view: { events: [] } });
  });

  it("moves the association on merge, including queued attachments, and detaches on true deletion", async () => {
    const body = gathering({ gameId: "g1" });
    await write(people.cap, body);
    await answer(people.player, reply(body.requestId));
    await inServer((sql) => {
      moveDependents(sql, "g1", "g3", now);
      sql.exec("DELETE FROM games WHERE id = 'g1'");
    });
    expect(await detail(people.player, "g3")).toMatchObject({
      hero: {
        events: [
          {
            id: body.requestId,
            gameId: "g3",
            myAnswer: "in",
            game: { linkedStartsAt: now + 3600 },
          },
        ],
      },
    });
    expect(await write(people.alt, gathering({ gameId: "g1" }))).toMatchObject({
      result: { current: { gameId: "g3" } },
    });
    await inServer((sql) => {
      deleteGame(
        sql,
        {
          actorId: people.cap.id,
          access: { manager: false },
          rank: () => "captain",
        },
        "g3",
      );
    });
    expect(await write(people.cap, body)).toMatchObject({
      code: "unknown-game",
    });
    expect(
      await inServer((sql) =>
        sql
          .exec(
            "SELECT game_id,linked_starts_at,version FROM team_events WHERE id=?",
            body.requestId,
          )
          .one(),
      ),
    ).toEqual({ game_id: null, linked_starts_at: null, version: 3 });
    expect(await schedule(people.player)).toHaveProperty(
      "items",
      expect.arrayContaining([
        expect.objectContaining({
          event: expect.objectContaining({
            id: body.requestId,
            game: null,
            myAnswer: "in",
          }),
        }),
      ]),
    );
  });

  it("hides an archived fixture without taking the gathering away from its active team", async () => {
    const body = gathering({ gameId: "g1" });
    await write(people.cap, body);
    await inServer((sql) => {
      sql.exec("UPDATE games SET archived_at = ? WHERE id = 'g1'", now);
    });
    expect(await write(people.cap, body)).toMatchObject({
      code: "unknown-game",
    });
    expect(await write(people.mgr, gathering({ gameId: "g1" }))).toMatchObject({
      code: "unknown-game",
    });
    expect(await answer(people.player, reply(body.requestId))).toHaveProperty(
      "result.counts.in",
      1,
    );
    expect(await detail(people.player)).toBeNull();
    expect(await events(people.alt)).toMatchObject({
      view: { events: [{ id: body.requestId, gameId: null, game: null }] },
    });
  });
});

const announce = (text: string, patch: object = {}) => ({
  action: "announcement-add",
  team: "t1",
  gameId: "g1",
  requestId: crypto.randomUUID(),
  text,
  ...patch,
});
const revise = (
  announcementId: string,
  expectedVersion: number,
  text: string,
) =>
  announce(text, {
    action: "announcement-edit",
    announcementId,
    expectedVersion,
  });
const withdraw = (announcementId: string, expectedVersion: number) => ({
  action: "announcement-remove",
  team: "t1",
  gameId: "g1",
  requestId: crypto.randomUUID(),
  announcementId,
  expectedVersion,
});

describe("team-only game announcements", () => {
  it("orders multiple notices by latest change and keeps reads consistent without delivering anything", async () => {
    const first = announce("  Use the side door  ");
    const second = announce("White jerseys");
    const initial = await revision();
    const posted = await Promise.all([
      write(people.cap, first),
      write(people.cap, first),
    ]);
    const one = {
      id: first.requestId,
      gameId: "g1",
      text: "Use the side door",
      audience: "team",
      by: "Kim",
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    expect(posted[0]).toMatchObject({
      result: { saved: true, changed: true, current: one },
    });
    expect(posted[1]).toEqual(posted[0]);
    expect(await revision()).toBe(initial + 1);
    expect(await write(people.alt, second)).toHaveProperty(
      "result.saved",
      true,
    );
    const announcements = [
      { id: second.requestId, text: second.text, by: "Sam" },
      one,
    ];
    expect(await snapshot(people.mgr, "g1", initial)).toMatchObject({
      game: { announcements },
    });
    expect(await workshop().gamedayHome(people.cap, "t1")).toMatchObject({
      view: { today: { announcements } },
    });
    expect(await home(people.player)).toMatchObject({
      hero: { announcements },
    });
    expect(await detail(people.player)).toMatchObject({
      hero: { announcements },
    });
    const edit = revise(first.requestId, 1, "Use the main entrance");
    const changed = await write(people.alt, edit);
    expect(changed).toMatchObject({
      result: {
        saved: true,
        current: { ...one, by: "Sam", version: 2, text: edit.text },
      },
    });
    expect(await detail(people.both)).toMatchObject({
      hero: { announcements: [{ text: edit.text }, { text: second.text }] },
    });
    expect(await write(people.cap, withdraw(first.requestId, 1))).toMatchObject(
      {
        result: {
          conflict: { current: { text: edit.text }, by: "Sam", at: now },
        },
      },
    );
    const removed = withdraw(first.requestId, 2);
    expect(await write(people.mgr, removed)).toMatchObject({
      result: { saved: true, changed: true, current: null },
    });
    await evictDurableObject(workshop());
    expect(await write(people.mgr, removed)).toHaveProperty(
      "result.saved",
      true,
    );
    expect(await write(people.alt, edit)).toHaveProperty(
      "code",
      "unknown-game",
    );
    expect(await write(people.cap, first)).toHaveProperty(
      "code",
      "unknown-game",
    );
    expect(await detail(people.both)).toMatchObject({
      hero: { announcements: [{ text: second.text }] },
    });
    expect(await revision()).toBe(initial + 4);
    await inServer((sql) => {
      expect(sql.exec("SELECT note FROM games WHERE id='g1'").one().note).toBe(
        "Private game note",
      );
      for (const table of [
        "notices",
        "posts",
        "game_changes",
        "availability",
        "event_answers",
      ])
        expect(sql.exec(`SELECT 1 FROM ${table}`).toArray()).toEqual([]);
    });
  });

  it("refuses cross-team references, revoked access and stale edits after a role downgrade", async () => {
    const privateNote = announce("Meeting point");
    expect(await write(people.alt, privateNote)).toHaveProperty(
      "result.saved",
      true,
    );
    const redNote = announce("Red team only", { team: "t2", gameId: "g2" });
    expect(await write(people.rival, redNote)).toHaveProperty(
      "result.saved",
      true,
    );
    for (const who of [people.sub, people.player, people.rival, people.both])
      expect(await write(who, privateNote)).toHaveProperty(
        "code",
        "not-captain",
      );
    expect(
      await write(people.mgr, announce("Wrong team", { gameId: "g2" })),
    ).toHaveProperty("code", "unknown-game");
    expect(
      await write(people.mgr, revise(redNote.requestId, 1, "Read this")),
    ).toHaveProperty("error", "Announcement not found.");
    expect(
      await write(people.cap, withdraw(redNote.requestId, 1)),
    ).toHaveProperty("error", "Announcement not found.");
    expect(JSON.stringify(await detail(people.both))).not.toContain(
      redNote.text,
    );
    expect(JSON.stringify(await detail(people.both, "g2"))).not.toContain(
      privateNote.text,
    );
    expect(await detail(people.mgr)).toBeNull();
    expect(await detail(people.sub)).toBeNull();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_rank_overrides(team_id,person_id,rank,set_by,set_at) VALUES('t1','alt','player','test',0)",
      );
    });
    expect(await write(people.alt, privateNote)).toHaveProperty(
      "code",
      "not-captain",
    );
    expect(await detail(people.alt)).toHaveProperty(
      "hero.announcements.0.text",
      privateNote.text,
    );
    expect(
      await write(people.alt, revise(privateNote.requestId, 1, "Changed")),
    ).toHaveProperty("code", "not-captain");
    expect(
      await write(
        { ...people.alt, roles: [manager, blue, alternate] },
        revise(privateNote.requestId, 1, "Acting for Blue"),
      ),
    ).toHaveProperty("result.saved", true);
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at = ? WHERE id = 't1'", now);
    });
    expect(await write(people.mgr, announce("After archive"))).toHaveProperty(
      "code",
      "not-captain",
    );
    expect(await detail(people.both)).toBeNull();
  });

  it("validates content and audience, and orders two competing changes atomically", async () => {
    for (const input of [
      announce(" "),
      announce("\0"),
      announce("x".repeat(301)),
      announce("Send", { audience: "server" }),
      announce("Send", { text: 100 }),
    ])
      expect(await write(people.cap, input)).toHaveProperty(
        "code",
        "bad-input",
      );
    const add = announce("x".repeat(300));
    expect(await write(people.cap, add)).toHaveProperty("result.saved", true);
    expect(
      await write(people.cap, { ...add, text: "collision" }),
    ).toHaveProperty("code", "bad-input");
    const race = await Promise.all([
      write(people.alt, revise(add.requestId, 1, "East entrance")),
      write(people.cap, revise(add.requestId, 1, "West entrance")),
    ]);
    expect(
      race.filter((r) => "result" in r && "saved" in r.result),
    ).toHaveLength(1);
    expect(
      race.filter((r) => "result" in r && "conflict" in r.result),
    ).toHaveLength(1);
    expect(await revision()).toBe(2);
  });
});

it("refreshes the linked game's counts on a reply without touching the event version", async () => {
  const body = gathering({ gameId: "g1" });
  await write(people.cap, body);
  const before = await revision();
  const otherTeam = await revision("g2");
  const called = reply(body.requestId);
  const applied = await answer(people.player, called);
  expect(await answer(people.player, called)).toEqual(applied);
  expect(await answer(people.player, reply(body.requestId))).toHaveProperty(
    "result.answer.changed",
    false,
  );
  expect(await revision()).toBe(before + 1);
  expect(await revision("g2")).toBe(otherTeam);
  const updated = await snapshot(people.cap, "g1", before);
  expect(updated).toMatchObject({
    game: { events: [{ version: 1, counts: { in: 1, maybe: 0, out: 0 } }] },
  });
  expect(updated).not.toHaveProperty("game.events.0.answers");
  expect(await snapshot(people.cap, "g1", before + 1)).toMatchObject({
    game: { unchanged: true },
  });
  expect(
    await answer(people.player, {
      ...reply(body.requestId, "out"),
      expectedVersion: null,
    }),
  ).toEqual({ error: "Answers changed." });
  expect(await revision()).toBe(before + 1);
  await answer(people.player, {
    ...reply(body.requestId, "out"),
    expectedVersion: 0,
  });
  expect(await revision()).toBe(before + 2);
  expect(await snapshot(people.alt)).toMatchObject({
    game: { events: [{ version: 1, counts: { in: 0, maybe: 0, out: 1 } }] },
  });
});

it("keeps private reads scoped to current membership, including announcement bylines", async () => {
  const body = gathering({ gameId: "g1" });
  const note = announce("Meet in the lobby");
  await write(people.cap, body);
  await write(people.cap, note);
  await write(people.mgr, announce("Use the ramp"));
  await answer(people.player, reply(body.requestId, "out"));
  const privateRead = () =>
    inServer((sql) =>
      playerGameExtras(
        sql,
        {
          personId: "player",
          rank: (id) => (id === "t1" ? "player" : null),
          now,
          zone,
        },
        "g1",
      ),
    );
  expect(await privateRead()).toMatchObject({
    events: [{ id: body.requestId, myAnswer: "out", myAnswerVersion: 0 }],
    announcements: [{ by: null }, { by: "Kim" }],
  });
  for (const name of [people.cap.id, "cap", "kim@example.com", ""]) {
    await inServer((sql) => {
      sql.exec("UPDATE people SET name = ? WHERE id='cap'", name);
    });
    expect(await privateRead()).toMatchObject({
      announcements: [{ by: null }, { by: null }],
    });
  }
  await inServer((sql) => {
    sql.exec("UPDATE people SET name = 'Kim' WHERE id='cap'");
    sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id='cap'");
    expect(
      playerGameExtras(sql, { personId: "sub", rank: () => null, now }, "g1"),
    ).toBeNull();
    expect(
      playerGameExtras(
        sql,
        {
          personId: "player",
          rank: (id) => (id === "t1" ? "player" : null),
          now,
        },
        "g2",
      ),
    ).toBeNull();
  });
  expect(await privateRead()).toMatchObject({
    announcements: [{ by: null }, { by: null }],
  });
  await inServer((sql) => {
    sql.exec("UPDATE teams SET archived_at = ? WHERE id='t1'", now);
  });
  expect(await privateRead()).toBeNull();
});

it("moves game announcements on merge but never hands one to another team", async () => {
  const notice = announce("Use the ramp");
  await write(people.cap, notice);
  await inServer((sql) => {
    moveDependents(sql, "g1", "g3", now);
    sql.exec("DELETE FROM games WHERE id='g1'");
  });
  expect(await detail(people.player, "g3")).toMatchObject({
    hero: {
      announcements: [{ gameId: "g3", id: notice.requestId, version: 2 }],
    },
  });
  expect(
    await write(people.alt, revise(notice.requestId, 1, "Late edit")),
  ).toHaveProperty("result.conflict.current.gameId", "g3");
  await inServer((sql) => {
    sql.exec("UPDATE games SET team_id = 't2' WHERE id = 'g3'");
  });
  expect(await detail(people.both, "g3")).toMatchObject({
    hero: { announcements: [] },
  });
  expect(await write(people.cap, notice)).toHaveProperty(
    "code",
    "unknown-game",
  );
  await inServer((sql) => {
    deleteGame(
      sql,
      {
        rank: () => "captain",
        actorId: people.rival.id,
        access: { manager: false },
      },
      "g3",
    );
    expect(sql.exec("SELECT id FROM game_announcements").toArray()).toEqual([]);
  });
});

it("refuses duplicate delivery while paused or with Teams disabled", async () => {
  const notice = announce("West door");
  const body = gathering({ gameId: "g1" });
  const called = reply(body.requestId);
  await write(people.cap, notice);
  await write(people.alt, body);
  await answer(people.player, called);
  for (const paused of [true, false]) {
    await inServer((_, storage) => {
      if (paused) storage.kv.put("suspended", { at: now });
      else {
        storage.kv.delete("suspended");
        storage.kv.put("modules", { team: { on: false, at: now, by: "test" } });
      }
    });
    for (const result of [
      await write(people.cap, notice),
      await write(people.alt, body),
      await answer(people.player, called),
    ]) {
      expect(result).toHaveProperty("error");
      expect(result).not.toHaveProperty("result");
    }
  }
});

it("keeps a late game answer and personal note separate when gathering replies and notices change", async () => {
  await inServer((sql) => {
    sql.exec(
      `INSERT INTO availability (game_id,person_id,status,timing,note,source,set_by,set_at,first_set_at,running_late_at,running_late_minutes)
       VALUES ('g1','player','in','late','Traffic on the bridge','web','player',?,?,?,15)`,
      now,
      now,
      now,
    );
  });
  const read = () =>
    inServer((sql) =>
      sql
        .exec(
          "SELECT * FROM availability WHERE game_id='g1' AND person_id='player'",
        )
        .one(),
    );
  const before = await read();
  const body = gathering({ gameId: "g1" });
  await write(people.cap, body);
  await answer(people.player, reply(body.requestId, "out"));
  const notice = announce("New entrance");
  await write(people.cap, notice);
  await write(people.alt, revise(notice.requestId, 1, "North entrance"));
  expect(await read()).toEqual(before);
  expect(await detail(people.player)).toMatchObject({
    hero: {
      events: [{ myAnswer: "out" }],
      announcements: [{ text: "North entrance" }],
    },
  });
  expect(JSON.stringify(await detail(people.both))).not.toContain(
    "Traffic on the bridge",
  );
  await write(people.alt, withdraw(notice.requestId, 2));
  expect(await read()).toEqual(before);
});

it("keeps a withdrawn notice withdrawn even after the operation cache is pruned", async () => {
  const notice = announce("Old directions");
  expect(await write(people.cap, notice)).toHaveProperty("result.saved", true);
  expect(await write(people.alt, withdraw(notice.requestId, 1))).toHaveProperty(
    "result.saved",
    true,
  );
  await inServer((sql) => {
    sql.exec("DELETE FROM gameday_ops");
  });
  expect(await write(people.cap, notice)).toHaveProperty(
    "error",
    "Announcement not found.",
  );
  expect(await detail(people.player)).toMatchObject({
    hero: { announcements: [] },
  });
});

it("uses live membership for a player's own answer even when the member sync has older roles", async () => {
  const event = gathering({ gameId: "g1" });
  await write(people.cap, event);
  const sent = reply(event.requestId, "maybe");
  await answer(people.player, sent);
  await inServer((sql) => {
    sql.exec("UPDATE profiles SET roles='[]' WHERE person_id='player'");
  });
  const current = {
    myAnswer: "maybe",
    myAnswerVersion: 0,
    counts: { in: 0, maybe: 1, out: 0 },
  };
  expect(await detail(people.player)).toMatchObject({
    hero: { events: [current] },
  });
  expect(await schedule(people.player)).toMatchObject({
    items: [{ event: current }],
  });
  const departed = { ...people.player, roles: [] };
  expect(await detail(departed)).toBeNull();
  expect(await answer(departed, sent)).toEqual({ error: "Event not found." });
});
