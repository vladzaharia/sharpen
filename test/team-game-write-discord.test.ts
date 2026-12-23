import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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

const click = (customId: string, who: Actor = captain, values?: string[]) =>
  interaction({
    member: member(who),
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId, ...(values ? { values } : {}) },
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
/** Add game as a person does it: the private step, then the modal. */
const added = async (
  fields: Record<string, string> = {},
  who = captain,
  opponentTeam = "",
) => {
  const { kind = "scrimmage", ...form } = { ...FORM, ...fields };
  if (who.id === captain.id) {
    await send(click("tm:game:t1:add", who));
    await send(click("tm:game:t1:add-kind", who, [kind]));
    if (opponentTeam)
      await send(click("tm:game:t1:add-opponent", who, [opponentTeam]));
    await send(click("tm:game:t1:add-next", who));
  }
  return send(submit("tm:game:t1:add-submit", form, who));
};
// The refusal says why in its title, with a heading's full stop dropped.
const said = (message: string) => message.replace(/\.$/, "");

describe("Add game from Discord", () => {
  it("stores what the web action stores for the same input", async () => {
    await seed();
    expect(text(await added())).toContain("Game added");
    expect(await web(manager, WEB)).toBe("");
    const [discord, site] = await games();
    expect(shape(discord as Stored)).toEqual(shape(site as Stored));
    expect(discord?.opponent).toBe("Visitors");
  });

  it("stores what Game Day stores for a Captain, as the dashboard does for a manager", async () => {
    await seed();
    expect(await web(manager, WEB)).toBe("");
    const out = await workshop().submitGameday(captain, {
      opId: crypto.randomUUID(),
      action: "game-add",
      teamId: "t1",
      kind: "scrimmage",
      date: "2030-01-15",
      time: "19:00",
      opponent: "Visitors",
      rink: "Rink 1",
    });
    expect("result" in out).toBe(true);
    const [site, gameDay] = await games();
    expect(shape(gameDay as Stored)).toEqual(shape(site as Stored));
  });

  it("a practice has no opponent, as on the web", async () => {
    await seed();
    await added({ kind: "practice" });
    await web(manager, { ...WEB, kind: "practice", opponent: undefined });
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
      [{ date: "15/1/2030" }, { date: "15/1/2030" }],
      [{ time: "7pm" }, { time: "7pm" }],
    ];
    for (const [form, body] of cases) {
      const reason = await web(manager, { ...WEB, ...body });
      expect(reason).not.toBe("");
      const reply = text(await added(form));
      // A time or a day that is not written as asked, or that the clocks skip, has one refusal; the rest keep the web's words.
      expect(reply).toContain(
        form.time === "7pm"
          ? "is not a time. Nothing was saved"
          : form.date === "15/1/2030"
            ? "is not a day. Nothing was saved"
            : form.date === "2030-03-10"
              ? "2:30 AM does not exist on Mar 10. Nothing was saved"
              : said(reason),
      );
      expect(reply).toContain("tm:v:-:form:");
    }
    expect(await count()).toBe(0);
  });

  it("takes the zone after the time to choose one of a time that happens twice", async () => {
    await seed();
    await added({ date: "2030-11-03", time: "01:30 PST" });
    await web(manager, {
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
    await send(click("tm:game:t1:add"));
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
    const step = text(await send(click("tm:game:t1:add")));
    for (const control of ["add-kind", "add-opponent", "add-next"])
      expect(step).toContain(`tm:game:t1:${control}`);
    const modal = text(await send(click("tm:game:t1:add-next")));
    expect(modal).toContain("tm:game:t1:add-submit");
    for (const label of ["Date", "Opponent", "Rink", "Length", "Pacific"])
      expect(modal).toContain(label);
    expect(modal).not.toContain("Type");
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
    const form = /tm:v:-:form:[0-9a-f-]{36}/.exec(refusal)?.[0] as string;
    expect(text(await send(click(form)))).toContain("19:30");
    expect(text(await send(click("tm:game:t1:add-anyway")))).toContain(
      "Game added",
    );
    expect(await count()).toBe(2);
    expect(text(await send(click("tm:game:t1:add-anyway")))).toContain(
      "tm:game:t1:add-kind",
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
      await web(manager, {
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
    const reason = await web(manager, {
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
    expect(await web(manager, { action: "game-cancel", id: b })).toBe("");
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

  it("Manage offers Add game with no game, beside Manage game with one, and never to a player", async () => {
    await seed();
    const command = (who: Actor) =>
      send(
        interaction({
          member: member(who),
          type: 3,
          data: { custom_id: "tm:me:-:team" },
        }),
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
      ...customIds(await send(click("tm:game:t1:add-next"))),
      ...customIds(await send(click(`tm:game:${id}:edit`))),
      ...customIds(await added({ date: "2020-01-01" })).filter(
        (value) => !value.startsWith("tm:v:"),
      ),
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

const inputs = (value: unknown): { max_length?: number; value?: string }[] => {
  const found: { max_length?: number; value?: string }[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const part = node as Record<string, unknown>;
    if (part.type === 4) found.push(part);
    for (const child of Object.values(part)) walk(child);
  };
  walk(value);
  return found;
};

describe("fixes from review", () => {
  it("Edit game opens for a stored 120-character opponent, rink and locker room", async () => {
    await seed();
    const id = await game();
    const long = "x".repeat(120);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET opponent = ?, rink = ?, locker_room = ? WHERE id = ?",
        long,
        long,
        long,
        id,
      ),
    );
    const fields = inputs(await send(click(`tm:game:${id}:edit`)));
    expect(fields.filter((field) => field.value === long)).toHaveLength(3);
    for (const field of fields)
      expect(field.value?.length ?? 0).toBeLessThanOrEqual(
        field.max_length ?? 0,
      );
  });

  it("keeps the chosen time of a day that happens twice when only the date changes", async () => {
    await seed();
    const [a, b] = [await game(), await game()];
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET local_time = '01:30', starts_at = starts_at WHERE id IN (?, ?)",
        a,
        b,
      ),
    );
    const refused = text(
      await edit(a, { ...same, time: "01:30", date: "2030-11-03" }),
    );
    expect(refused).toContain("twice");
    const saved = text(
      await edit(a, { ...same, time: "01:30 PST", date: "2030-11-03" }),
    );
    expect(saved).toContain("Game saved");
    expect(
      await web(manager, {
        action: "game-edit",
        id: b,
        date: "2030-11-03",
        pick: "PST",
      }),
    ).toBe("");
    expect((await row(a)).starts_at).toBe((await row(b)).starts_at);
    expect((await row(a)).local_date).toBe("2030-11-03");
  });

  it("reads the zone from settings", async () => {
    await seed();
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<Record<string, unknown>>("settings");
      state.storage.kv.put("settings", {
        ...stored,
        timeZone: "America/New_York",
      });
    });
    await send(click("tm:game:t1:add"));
    expect(text(await send(click("tm:game:t1:add-next")))).toContain("Eastern");
    await added();
    expect((await games())[0]?.time_zone).toBe("America/New_York");
  });

  it("a validation refusal carries the denied mark and the panel names the type", async () => {
    await seed();
    const refused = text(await added({ date: "2020-01-15" }));
    expect(refused).toContain("sharpen_denied");
    const ok = text(await added({ kind: "practice" }));
    expect(ok).toContain("Practice");
    expect(ok).not.toContain("Game <t:");
  });

  it("says Captains and Alternates only to a manager with no rank", async () => {
    await seed();
    expect(CA_ONLY).toBe("Captains and Alternates only");
  });

  it("refuses a Captain of another team, with forged ids", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
    });
    const id = await game();
    // A Captain of t2 only.
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', '100000000000000041', 'test', 0)",
      ),
    );
    const other: Actor = {
      id: "100000000000000009",
      name: "Other",
      roles: ["100000000000000041", captainRole],
      permissions: "0",
    };
    const before = await row(id);
    for (const customId of [
      `tm:game:${id}:edit`,
      `tm:game:${id}:cancel`,
      `tm:game:${id}:cancel-confirm`,
      "tm:game:t1:add",
      "tm:game:t1:add-next",
      "tm:game:t1:add-kind",
    ]) {
      const reply = text(await send(click(customId, other, ["game"])));
      expect(reply).toContain("My games");
    }
    expect(text(await edit(id, { ...same, rink: "Mine" }, other))).toContain(
      "My games",
    );
    expect(text(await added({}, other))).toContain("My games");
    expect(await row(id)).toEqual(before);
    expect(await count()).toBe(1);
  });
});

/** The Captain, leading the second team t2 as well. */
async function leadBoth(): Promise<Actor> {
  const role = "100000000000000041";
  await inServer((sql) =>
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', ?, 'test', 0)",
      role,
    ),
  );
  return { ...captain, roles: [...captain.roles, role] };
}

describe("Add game against a server team", () => {
  const seedOther = () =>
    inServer((sql) =>
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')"),
    );
  const sorted = (rows: Stored[]) =>
    rows
      .map(shape)
      .sort((a, b) => String(a.team_id).localeCompare(String(b.team_id)));

  it("lists the other teams and Another team, and sends the team as the web does", async () => {
    await seed();
    await seedOther();
    const both = await leadBoth();
    const step = await send(click("tm:game:t1:add", both));
    const text_ = text(step);
    expect(text_).toContain("Red Team");
    expect(text_).not.toContain("Blue Team");
    expect(text_).toContain("Another team");
    await send(click("tm:game:t1:add-opponent", both, ["t2"]));
    await send(click("tm:game:t1:add-next", both));
    // With a team chosen the modal holds no Opponent text.
    expect(text(await send(click("tm:game:t1:add-next", both)))).not.toContain(
      '"Opponent"',
    );
    expect(
      text(
        await send(
          submit(
            "tm:game:t1:add-submit",
            {
              date: "2030-01-15",
              time: "19:00",
              rink: "Rink 1",
              minutes: "90",
            },
            both,
          ),
        ),
      ),
    ).toContain("Game added");
    const discord = sorted(await games());
    expect(discord).toHaveLength(2);
    await inServer((sql) => sql.exec("DELETE FROM games"));
    expect(
      await web(manager, {
        ...WEB,
        opponent: undefined,
        opponentTeamId: "t2",
        minutes: 90,
      }),
    ).toBe("");
    expect(sorted(await games())).toEqual(discord);
    expect(discord.map((game) => game.opponent).sort()).toEqual([
      "Blue Team",
      "Red Team",
    ]);
  });

  it("offers and accepts no team the Captain does not lead", async () => {
    await seed();
    await seedOther();
    const step = text(await send(click("tm:game:t1:add")));
    expect(step).not.toContain("Red Team");
    expect(step).toContain("Another team");
    await send(click("tm:game:t1:add-opponent", captain, ["t2"]));
    await send(submit("tm:game:t1:add-submit", FORM));
    expect((await games()).map((game) => game.team_id)).toEqual(["t1"]);
  });

  it("stores no pair when the other team's role goes after it was chosen", async () => {
    await seed();
    await seedOther();
    const both = await leadBoth();
    await send(click("tm:game:t1:add", both));
    await send(click("tm:game:t1:add-opponent", both, ["t2"]));
    await send(submit("tm:game:t1:add-submit", FORM, captain));
    expect(await count()).toBe(0);
  });

  it("Another team keeps the free text, Length is stored and a bad Length is refused", async () => {
    await seed();
    await seedOther();
    await send(click("tm:game:t1:add"));
    await send(click("tm:game:t1:add-opponent", captain, ["other"]));
    expect(text(await send(click("tm:game:t1:add-next")))).toContain(
      "Opponent",
    );
    await send(submit("tm:game:t1:add-submit", { ...FORM, minutes: "90" }));
    const [stored] = await games();
    expect(stored?.opponent).toBe("Visitors");
    expect((Number(stored?.ends_at) - Number(stored?.starts_at)) / 60).toBe(90);
    await inServer((sql) => sql.exec("DELETE FROM games"));
    const refused = text(
      await send(submit("tm:game:t1:add-submit", { ...FORM, minutes: "5" })),
    );
    expect(refused).toContain("add-next");
    expect(await count()).toBe(0);
  });

  it("Edit hides Opponent on a paired game", async () => {
    await seed();
    await seedOther();
    await added({}, await leadBoth(), "t2");
    const [mine] = (await games()).filter((game) => game.team_id === "t1");
    const id = (mine as Stored).id as string;
    expect(text(await send(click(`tm:game:${id}:edit`)))).not.toContain(
      '"Opponent"',
    );
  });
});

describe("A refused game form", () => {
  /** Presses the reply's "Open it again" and returns the form it opens. */
  const reopened = async (reply: string) => {
    const id = /tm:v:-:form:[0-9a-f-]{36}/.exec(reply)?.[0] as string;
    expect(id).toBeDefined();
    return text(await send(click(id)));
  };

  it("keeps what was typed in Edit game", async () => {
    await seed();
    const id = await game();
    await send(click(`tm:game:${id}:edit`));
    const reply = text(
      await edit(id, { ...same, time: "7pm", rink: "Rink 9" }),
    );
    const form = await reopened(reply);
    expect(form).toContain("7pm");
    expect(form).toContain("Rink 9");
  });

  it("keeps what was typed in Add game", async () => {
    await seed();
    const form = await reopened(
      text(await added({ time: "7pm", rink: "Rink 9" })),
    );
    expect(form).toContain("7pm");
    expect(form).toContain("Rink 9");
  });
});

describe("Add game state", () => {
  afterEach(() => vi.useRealTimers());
  const later = () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * 60_000);
  };

  it("shows the first step again when the step is 16 minutes old", async () => {
    await seed();
    await inServer((sql) =>
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')"),
    );
    await send(click("tm:game:t1:add"));
    await send(click("tm:game:t1:add-opponent", captain, ["t2"]));
    later();
    const reply = text(await send(submit("tm:game:t1:add-submit", FORM)));
    expect(reply).toContain("tm:game:t1:add-kind");
    expect(reply).toContain("tm:game:t1:add-next");
    expect(await count()).toBe(0);
    // The expired choice is gone: the step starts again with Another team.
    expect(text(await send(click("tm:game:t1:add-next")))).toContain(
      "tm:game:t1:add-kind",
    );
  });

  it("forgets a draft after 16 minutes, and Add anyway shows the first step", async () => {
    await seed();
    await added();
    await inServer((sql) => sql.exec("UPDATE games SET source = 'league'"));
    await added({ time: "19:30" });
    later();
    expect(text(await send(click("tm:game:t1:add-next")))).toContain(
      "tm:game:t1:add-kind",
    );
    const reply = text(await send(click("tm:game:t1:add-anyway")));
    expect(reply).toContain("tm:game:t1:add-kind");
    expect(await count()).toBe(1);
  });

  it("keeps a choice that is only a few minutes old", async () => {
    await seed();
    await send(click("tm:game:t1:add"));
    await send(click("tm:game:t1:add-kind", captain, ["practice"]));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(text(await send(click("tm:game:t1:add-next")))).toContain(
      "tm:game:t1:add-submit",
    );
  });

  it("ignores an opponent that is forged or archived", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
      sql.exec(
        "INSERT INTO teams (id, name, archived_at) VALUES ('t3', 'Old Team', 5)",
      );
    });
    const both = await leadBoth();
    await send(click("tm:game:t1:add", both));
    await send(click("tm:game:t1:add-opponent", both, ["t2"]));
    for (const forged of ["t3", "t1", "nope"]) {
      const reply = text(
        await send(click("tm:game:t1:add-opponent", both, [forged])),
      );
      expect(reply).not.toContain("Old Team");
    }
    // The choice of t2 stands: the modal has no Opponent text and the game pairs with Red Team.
    await send(click("tm:game:t1:add-next", both));
    await send(
      submit(
        "tm:game:t1:add-submit",
        { date: "2030-01-15", time: "19:00", rink: "Rink 1" },
        both,
      ),
    );
    const names = (await games()).map((game) => game.opponent).sort();
    expect(names).toEqual(["Blue Team", "Red Team"]);
  });
});
