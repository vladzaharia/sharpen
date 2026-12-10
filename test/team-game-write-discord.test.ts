import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CA_ONLY, GAME_CANCEL_TELLS, WRITE_REFUSAL } from "../src/copy";
import type { Actor } from "../src/settings";
import { parseTeamId } from "../src/team/discord";
import { teamModule } from "../src/team/module";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const playerId = "100000000000000005";
const captain: Actor = {
  id: userId,
  name: "Skater",
  roles: [teamRole, captainRole],
  permissions: "0",
};
const player: Actor = {
  id: playerId,
  name: "Rookie",
  roles: [teamRole],
  permissions: "0",
};
// A manager with no rank on the team: Administrator permission.
const manager: Actor = {
  id: "100000000000000007",
  name: "Boss",
  roles: [],
  permissions: "8",
};
const member = (who: Actor) => ({
  user: { id: who.id, username: who.name },
  roles: who.roles,
  permissions: who.permissions,
});
const text = (response: unknown) => JSON.stringify(response);
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));
const send = (request: ReturnType<typeof interaction>) =>
  workshop().handle(request);

async function seed() {
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [id, name, discord] of [
      ["cap", "Skater", userId],
      ["pl", "Rookie", playerId],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, '')",
        id,
        name,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(id === "cap" ? [teamRole, captainRole] : [teamRole]),
      );
    }
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
}

const click = (customId: string, who: Actor = captain) =>
  interaction({
    member: member(who),
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId },
  });
const submit = (
  customId: string,
  fields: Record<string, string>,
  who: Actor = captain,
  id?: string,
) =>
  interaction({
    ...(id ? { id } : {}),
    member: member(who),
    type: 5,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      components: Object.entries(fields).map(([custom_id, value]) => ({
        type: 18,
        component:
          custom_id === "kind"
            ? { type: 3, custom_id, values: [value] }
            : { type: 4, custom_id, value },
      })),
    },
  });
const web = async (who: Actor, body: Record<string, unknown>) => {
  const out = await workshop().submitTeam(who, {
    requestId: crypto.randomUUID(),
    ...body,
  });
  return "error" in out ? out.error : "";
};

const COLUMNS =
  "team_id, starts_at, ends_at, time_zone, local_date, local_time, rink, opponent, kind, source, status, locker_room, note, edited";
type Stored = Record<string, string | number | null>;
const games = () =>
  inServer((sql) =>
    sql
      .exec<Stored>(`SELECT id, ${COLUMNS} FROM games ORDER BY created_at, id`)
      .toArray(),
  );
const shape = ({ id: _, ...rest }: Stored) => rest;
const count = async () => (await games()).length;

const FORM = {
  date: "2030-01-15",
  time: "19:00",
  opponent: "Visitors",
  rink: "Rink 1",
  kind: "scrimmage",
};
const WEB = {
  action: "game-add",
  teamId: "t1",
  kind: "scrimmage",
  date: "2030-01-15",
  time: "19:00",
  opponent: "Visitors",
  rink: "Rink 1",
};
const added = (fields: Record<string, string> = {}, who = captain) =>
  send(submit("tm:game:t1:add-submit", { ...FORM, ...fields }, who));
// The refusal says why in its title, with a heading's full stop dropped.
const said = (message: string) => message.replace(/\.$/, "");

describe("Add game from Discord", () => {
  it("stores what the web action stores for the same input", async () => {
    await seed();
    expect(text(await added())).toContain("Game added");
    expect(await web(captain, WEB)).toBe("");
    const [discord, site] = await games();
    expect(shape(discord as Stored)).toEqual(shape(site as Stored));
    expect(discord?.opponent).toBe("Visitors");
  });

  it("a practice has no opponent, as on the web", async () => {
    await seed();
    await added({ kind: "practice" });
    await web(captain, { ...WEB, kind: "practice", opponent: undefined });
    const [discord, site] = await games();
    expect(shape(discord as Stored)).toEqual(shape(site as Stored));
    expect(discord?.opponent).toBe("");
  });

  it("refuses what the web refuses, with the web's words, and stores nothing", async () => {
    await seed();
    const cases: [Record<string, string>, Record<string, unknown>][] = [
      [{ date: "2020-01-15" }, { date: "2020-01-15" }],
      // 1:30 happens twice on the fall-back day; 2:30 does not exist on the spring-forward day.
      [
        { date: "2030-11-03", time: "01:30" },
        { date: "2030-11-03", time: "01:30" },
      ],
      [
        { date: "2030-03-10", time: "02:30" },
        { date: "2030-03-10", time: "02:30" },
      ],
      [{ date: "15/01/2030" }, { date: "15/01/2030" }],
      [{ time: "7pm" }, { time: "7pm" }],
    ];
    for (const [form, body] of cases) {
      const reason = await web(captain, { ...WEB, ...body });
      expect(reason).not.toBe("");
      const reply = text(await added(form));
      expect(reply).toContain(said(reason));
      expect(reply).toContain('tm:game:t1:add"');
    }
    expect(await count()).toBe(0);
  });

  it("takes the zone after the time to choose one of a time that happens twice", async () => {
    await seed();
    await added({ date: "2030-11-03", time: "01:30 PST" });
    await web(captain, {
      ...WEB,
      date: "2030-11-03",
      time: "01:30",
      pick: "PST",
    });
    const [discord, site] = await games();
    expect(shape(discord as Stored)).toEqual(shape(site as Stored));
  });

  it("a duplicate delivery adds one game and answers the same", async () => {
    await seed();
    const request = submit("tm:game:t1:add-submit", FORM, captain, "7001");
    const first = text(await send(request));
    expect(text(await send(request))).toBe(first);
    expect(await count()).toBe(1);
  });

  it("is refused to a player, and to a manager with no rank, with a control to go on", async () => {
    await seed();
    const player_ = text(await send(click("tm:game:t1:add", player)));
    expect(player_).toContain(said(WRITE_REFUSAL));
    expect(player_).toContain("My games");
    const boss = text(await send(click("tm:game:t1:add", manager)));
    expect(boss).toContain(CA_ONLY);
    expect(boss).toContain("My games");
    for (const who of [player, manager]) {
      const reply = text(await added({}, who));
      expect(reply).toContain("My games");
    }
    expect(await count()).toBe(0);
    expect(text(await send(click("tm:game:nope:add")))).toContain(
      "Team not found",
    );
  });

  it("opens a modal with the same fields as the web form", async () => {
    await seed();
    const modal = text(await send(click("tm:game:t1:add")));
    expect(modal).toContain("tm:game:t1:add-submit");
    for (const label of ["Date", "Opponent", "Rink", "Type", "Pacific"])
      expect(modal).toContain(label);
  });

  it("offers Add anyway near a league game and adds once it is pressed", async () => {
    await seed();
    await added();
    await inServer((sql) => sql.exec("UPDATE games SET source = 'league'"));
    const refusal = text(await added({ time: "19:30" }));
    expect(refusal).toContain("A league game is within 3 hours");
    expect(refusal).toContain("tm:game:t1:add-anyway");
    expect(await count()).toBe(1);
    // The refusal keeps the draft, so the modal opens with it again.
    expect(text(await send(click("tm:game:t1:add")))).toContain("19:30");
    expect(text(await send(click("tm:game:t1:add-anyway")))).toContain(
      "Game added",
    );
    expect(await count()).toBe(2);
    expect(text(await send(click("tm:game:t1:add-anyway")))).toContain(
      "Add game again",
    );
  });
});

let made = 0;
const game = (startsAt = Math.floor(Date.now() / 1000) + 86400) =>
  inServer((sql) => {
    const id = `g${++made}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'Rink 2', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 4500,
    );
    return id;
  });
const row = (id: string) =>
  inServer((sql) =>
    sql
      .exec<Stored>(`SELECT ${COLUMNS}, revision FROM games WHERE id = ?`, id)
      .one(),
  );
const edit = (id: string, fields: Record<string, string>, who = captain) =>
  send(submit(`tm:game:${id}:edit-submit`, fields, who));
const same = {
  date: "2030-01-01",
  time: "12:00",
  rink: "Rink 2",
  opponent: "Wolves",
  lockerRoom: "",
};

describe("Edit game from Discord", () => {
  it("opens with today's values", async () => {
    await seed();
    const id = await game();
    const modal = text(await send(click(`tm:game:${id}:edit`)));
    expect(modal).toContain(`tm:game:${id}:edit-submit`);
    for (const value of ["2030-01-01", "12:00", "Rink 2", "Wolves"])
      expect(modal).toContain(value);
    expect(modal).toContain("Locker room");
  });

  it("stores what the web action stores for the same change", async () => {
    await seed();
    const [a, b] = [await game(), await game()];
    const reply = text(
      await edit(a, {
        ...same,
        date: "2030-02-01",
        time: "18:30",
        rink: "Rink 9",
        opponent: "Ice Owls",
        lockerRoom: "4",
      }),
    );
    expect(reply).toContain("Game saved");
    expect(
      await web(captain, {
        action: "game-edit",
        id: b,
        date: "2030-02-01",
        time: "18:30",
        rink: "Rink 9",
        opponent: "Ice Owls",
        lockerRoom: "4",
      }),
    ).toBe("");
    expect(await row(a)).toEqual(await row(b));
    expect((await row(a)).locker_room).toBe("4");
  });

  it("changes nothing when nothing changed, and refuses what the web refuses", async () => {
    await seed();
    const id = await game();
    const before = await row(id);
    expect(text(await edit(id, same))).not.toContain("Game saved");
    expect(await row(id)).toEqual(before);
    const reason = await web(captain, {
      action: "game-edit",
      id,
      date: "2030-11-03",
      time: "01:30",
    });
    const refused = text(
      await edit(id, { ...same, date: "2030-11-03", time: "01:30" }),
    );
    expect(refused).toContain(said(reason));
    expect(refused).toContain(`tm:game:${id}:edit"`);
    expect(await row(id)).toEqual(before);
  });

  it("is refused to a player and to a manager with no rank, and writes nothing", async () => {
    await seed();
    const id = await game();
    const before = await row(id);
    for (const who of [player, manager]) {
      for (const reply of [
        text(await send(click(`tm:game:${id}:edit`, who))),
        text(await edit(id, { ...same, rink: "Elsewhere" }, who)),
      ]) {
        expect(reply).toContain("My games");
        expect(reply).toMatch(new RegExp(`${said(WRITE_REFUSAL)}|${CA_ONLY}`));
      }
    }
    expect(await row(id)).toEqual(before);
  });

  it("a duplicate delivery saves once", async () => {
    await seed();
    const id = await game();
    const request = submit(
      `tm:game:${id}:edit-submit`,
      {
        ...same,
        rink: "Rink 9",
      },
      captain,
      "7002",
    );
    const first = text(await send(request));
    expect(text(await send(request))).toBe(first);
    const changes = await inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM game_changes WHERE game_id = ?",
            id,
          )
          .one().n,
    );
    expect(changes).toBe(1);
  });
});

describe("Cancel game from Discord", () => {
  it("asks first, says what players will see, and cancels as the web does", async () => {
    await seed();
    const [a, b] = [await game(), await game()];
    const ask = text(await send(click(`tm:game:${a}:cancel`)));
    expect(ask).toContain(GAME_CANCEL_TELLS);
    expect(ask).toContain(`tm:game:${a}:cancel-confirm`);
    expect(ask).toContain("Keep game");
    expect((await row(a)).status).toBe("scheduled");
    const done = text(await send(click(`tm:game:${a}:cancel-confirm`)));
    expect(await web(captain, { action: "game-cancel", id: b })).toBe("");
    expect(await row(a)).toEqual(await row(b));
    expect((await row(a)).status).toBe("cancelled");
    // A cancelled game shows Restore beside what happened, and restoring works.
    expect(done).toContain("Restore game");
    expect(done).toContain("Cancelled");
    expect(text(await send(click(`tm:game:${a}:manage`)))).toContain(
      `tm:game:${a}:restore`,
    );
    await send(click(`tm:game:${a}:restore-confirm`));
    expect((await row(a)).status).toBe("scheduled");
  });

  it("is refused to a player and to a manager with no rank, and a repeat press cancels once", async () => {
    await seed();
    const id = await game();
    for (const who of [player, manager])
      for (const action of ["cancel", "cancel-confirm"]) {
        const reply = text(await send(click(`tm:game:${id}:${action}`, who)));
        expect(reply).toContain("My games");
      }
    expect((await row(id)).status).toBe("scheduled");
    const request = click(`tm:game:${id}:cancel-confirm`);
    const first = text(await send(request));
    expect(text(await send(request))).toBe(first);
    const changes = await inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM game_changes WHERE game_id = ? AND field = 'status'",
            id,
          )
          .one().n,
    );
    expect(changes).toBe(1);
  });

  it("refuses a game that is over with a way back", async () => {
    await seed();
    const id = await game();
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'final' WHERE id = ?", id),
    );
    const reply = text(await send(click(`tm:game:${id}:cancel-confirm`)));
    expect(reply).toContain("This game is over");
    expect(reply).toContain("Manage game");
  });
});

const customIds = (value: unknown): string[] =>
  [...text(value).matchAll(/"custom_id":"(tm:[^"]+)"/g)].map((m) => m[1] ?? "");

describe("where the controls are", () => {
  it("the Game tab offers Edit, Cancel and Add to a Captain, and nothing of the kind to a manager with no rank", async () => {
    await seed();
    const id = await game();
    const tab = await send(click(`tm:game:${id}:game`));
    for (const action of ["edit", "cancel", "add"])
      expect(customIds(tab)).toContain(
        `tm:game:${action === "add" ? "t1" : id}:${action}`,
      );
    const boss = customIds(await send(click(`tm:game:${id}:game`, manager)));
    expect(boss.filter((id_) => /:(edit|cancel|add)$/.test(id_))).toEqual([]);
  });

  it("/team offers Add game with no game, beside Manage game with one, and never to a player", async () => {
    await seed();
    const command = (who: Actor) =>
      send(
        interaction({ member: member(who), type: 2, data: { name: "team" } }),
      );
    expect(customIds(await command(captain))).toContain("tm:game:t1:add");
    expect(customIds(await command(player))).not.toContain("tm:game:t1:add");
    const id = await game();
    const ids = customIds(await command(captain));
    expect(ids).toContain(`tm:game:${id}:manage`);
    expect(ids).toContain("tm:game:t1:add");
    expect(customIds(await command(player))).not.toContain("tm:game:t1:add");
  });

  it("every control fits Discord's limit and routes after a restart", async () => {
    await seed();
    const id = await game();
    const ids = [
      ...customIds(await send(click(`tm:game:${id}:game`))),
      ...customIds(await send(click(`tm:game:${id}:cancel`))),
      ...customIds(await send(click("tm:game:t1:add"))),
      ...customIds(await send(click(`tm:game:${id}:edit`))),
      ...customIds(await added({ date: "2020-01-01" })),
    ];
    expect(ids.length).toBeGreaterThan(8);
    for (const customId of ids) {
      expect(customId.length).toBeLessThanOrEqual(100);
      expect(parseTeamId(customId)).not.toBeNull();
    }
    // Nothing the id needs lives in memory: a press of every id reaches a handler that answers.
    for (const customId of ids.filter((value) => !value.includes("-submit")))
      expect(await send(click(customId))).toBeTruthy();
  });
});
