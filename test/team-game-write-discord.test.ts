import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CA_ONLY, WRITE_REFUSAL } from "../src/copy";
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
  them: "Wolves",
  rinkname: "Rink 1",
};
const WEB = {
  action: "game-add",
  teamId: "t1",
  kind: "scrimmage",
  date: "2030-01-15",
  time: "19:00",
  opponent: "Wolves",
  rink: "Rink 1",
};
/** Add a game as a person does it: the form, then what they filled in. */
const added = async (fields: Record<string, string> = {}, who = captain) => {
  if (who.id === captain.id) await send(click("tm:game:t1:add", who));
  return send(
    submit(
      "tm:game:t1:add-submit",
      { kind: "scrimmage", ...FORM, ...fields },
      who,
    ),
  );
};
// The refusal says why in its title, with a heading's full stop dropped.
const said = (message: string) => message.replace(/\.$/, "");

describe("Add game from Discord", () => {
  it("stores what the web action stores for the same input", async () => {
    await seed();
    expect(text(await added())).toContain("Scrimmage vs Wolves");
    expect(await web(manager, WEB)).toBe("");
    const [discord, site] = await games();
    expect(shape(discord as Stored)).toEqual(shape(site as Stored));
    expect(discord?.opponent).toBe("Wolves");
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
      opponent: "Wolves",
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

  it("refuses an hour that happens twice or never, and what else the web refuses", async () => {
    await seed();
    const cases: [Record<string, string>, string][] = [
      [{ date: "2020-01-15" }, ""],
      [{ date: "2030-11-03", time: "1:30 AM" }, "happens twice on Nov 3"],
      [
        { date: "2030-03-10", time: "2:30 AM" },
        "2:30 AM does not exist on Mar 10. Nothing was saved",
      ],
      [{ date: "15/1/2030" }, "is not a day"],
      [{ time: "quarter past 8" }, "is not a time. Nothing was saved"],
    ];
    for (const [form, words] of cases) {
      const reply = text(await added(form));
      expect(reply).toContain(
        words || said(await web(manager, { ...WEB, ...form })),
      );
      expect(reply).toContain("tm:v:-:form:");
    }
    expect(await count()).toBe(0);
  });

  it("takes the zone after the time to choose one of a time that happens twice", async () => {
    await seed();
    await added({ date: "2030-11-03", time: "1:30 AM PST" });
    await web(manager, {
      ...WEB,
      date: "2030-11-03",
      time: "01:30",
      pick: "PST",
    });
    const [discord, site] = await games();
    expect(shape(discord as Stored)).toEqual(shape(site as Stored));
  });

  it("the same form delivered twice makes one game and answers the same", async () => {
    await seed();
    await send(click("tm:game:t1:add"));
    const request = submit(
      "tm:game:t1:add-submit",
      { kind: "scrimmage", ...FORM },
      captain,
      "7001",
    );
    const first = text(await send(request));
    expect(text(await send(request))).toBe(first);
    expect(await count()).toBe(1);
  });

  it("is refused to a player, and to a manager with no rank, with a control to go on", async () => {
    await seed();
    const player_ = text(await send(click("tm:game:t1:add", player)));
    expect(player_).toContain(said(WRITE_REFUSAL));
    expect(player_).toContain("Next");
    const boss = text(await send(click("tm:game:t1:add", manager)));
    expect(boss).toContain(CA_ONLY);
    expect(boss).toContain("Next");
    for (const who of [player, manager]) {
      const reply = text(await added({}, who));
      expect(reply).toContain("Next");
    }
    expect(await count()).toBe(0);
    expect(text(await send(click("tm:game:nope:add")))).toContain(
      "Team not found",
    );
  });

  it("opens one form", async () => {
    await seed();
    const modal = text(await send(click("tm:game:t1:add")));
    expect(modal).toContain("tm:game:t1:add-submit");
    for (const label of ["What", "Against", "Day", "Time", "Rink"])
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
    // The refusal keeps the draft, so the form opens with it again.
    const form = /tm:v:-:form:[0-9a-f-]{36}/.exec(refusal)?.[0] as string;
    expect(text(await send(click(form)))).toContain("19:30");
    expect(text(await send(click("tm:game:t1:add-anyway")))).toContain(
      "Scrimmage vs Wolves",
    );
    expect(await count()).toBe(2);
    expect(text(await send(click("tm:game:t1:add-anyway")))).toContain(
      "The game was not added",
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
  send(submit(`tm:game:${id}:change-submit`, fields, who));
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
    expect(modal).toContain(`tm:game:${id}:change-submit`);
    for (const value of ["2030-01-01", "12:00 PM", "Rink 2"])
      expect(modal).toContain(value);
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
    expect(refused).toContain(`tm:game:${id}:change"`);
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
        expect(reply).toContain("Next");
        expect(reply).toMatch(new RegExp(`${said(WRITE_REFUSAL)}|${CA_ONLY}`));
      }
    }
    expect(await row(id)).toEqual(before);
  });

  it("a duplicate delivery saves once", async () => {
    await seed();
    const id = await game();
    const request = submit(
      `tm:game:${id}:change-submit`,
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
  it("asks first and cancels as the web does", async () => {
    await seed();
    const [a, b] = [await game(), await game()];
    const ask = text(await send(click(`tm:game:${a}:cancel`)));
    expect(ask).toContain(`tm:game:${a}:cancel-confirm`);
    expect(ask).toContain("Keep it");
    expect((await row(a)).status).toBe("scheduled");
    const done = text(await send(click(`tm:game:${a}:cancel-confirm`)));
    expect(await web(manager, { action: "game-cancel", id: b })).toBe("");
    expect(await row(a)).toEqual(await row(b));
    expect((await row(a)).status).toBe("cancelled");
    // A cancelled game shows Restore beside what happened, and restoring works.
    expect(done).toContain("Restore game");
    expect(done).toContain("Game cancelled");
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
        expect(reply).toContain("Next");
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
    expect(reply).toContain("Open the game");
  });
});

const customIds = (value: unknown): string[] =>
  [...text(value).matchAll(/"custom_id":"(tm:[^"]+)"/g)].map((m) => m[1] ?? "");

describe("where the controls are", () => {
  it("the Game page offers Change, Cancel and Add player to a Captain, and nothing of the kind to a manager with no rank", async () => {
    await seed();
    const id = await game();
    const tab = await send(click(`tm:game:${id}:game`));
    for (const to of [`${id}:change`, `${id}:cancel`, `t1:player-add:${id}`])
      expect(customIds(tab)).toContain(`tm:game:${to}`);
    const boss = customIds(await send(click(`tm:game:${id}:game`, manager)));
    expect(
      boss.filter((id_) => /:(change|cancel|player-add)(:|$)/.test(id_)),
    ).toEqual([]);
  });

  it("Everything offers a game and Manage to a Captain, and never to a player", async () => {
    await seed();
    const everything = async (who: Actor) =>
      text(await send(click("tm:me:-:everything", who)));
    expect(await everything(captain)).toContain('"own-game"');
    expect(await everything(player)).not.toContain('"own-game"');
    const id = await game();
    expect(await everything(captain)).toContain('"manage"');
    expect(await everything(player)).not.toContain('"manage"');
    // The team panel of an old message is the next game now.
    expect(customIds(await send(click("tm:me:-:team", captain)))).not.toContain(
      `tm:game:${id}:manage`,
    );
  });

  it("Manage lists more than four teams, 25 to a page, and checks the one picked", async () => {
    await seed();
    const roles = Array.from(
      { length: 26 },
      (_, n) => `2000000000000000${n + 10}`,
    );
    const lead = { ...captain, roles: [...captain.roles, ...roles] };
    await inServer((sql) => {
      for (let n = 2; n <= 27; n++) {
        const id = `t${String(n).padStart(2, "0")}`;
        sql.exec(
          "INSERT INTO teams (id, name) VALUES (?, ?)",
          id,
          `Team ${id}`,
        );
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          id,
          roles[n - 2],
        );
      }
    });
    const first = await send(click("tm:me:-:manage", lead));
    expect(customIds(first)).toContain("tm:me:-:manage:1");
    expect(text(first).match(/"value":"t/g)).toHaveLength(25);
    const second = await send(click("tm:me:-:manage:1", lead));
    expect(text(second).match(/"value":"t/g)).toHaveLength(2);
    expect(customIds(second)).not.toContain("tm:me:-:manage:2");
    const picked = await send(click("tm:me:-:manage", lead, ["t27"]));
    expect(text(picked)).toContain("Team t27 has no games yet");
    const forged = await send(click("tm:me:-:manage", lead, ["nobody"]));
    expect(text(forged)).toContain("Which team?");
  });

  it("every control fits Discord's limit and routes after a restart", async () => {
    await seed();
    const id = await game();
    const ids = [
      ...customIds(await send(click(`tm:game:${id}:game`))),
      ...customIds(await send(click(`tm:game:${id}:cancel`))),
      ...customIds(await send(click("tm:game:t1:add"))),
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
  it("Change it opens for a stored 120-character rink and locker room", async () => {
    await seed();
    const id = await game();
    const long = "x".repeat(120);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET rink = ?, locker_room = ? WHERE id = ?",
        long,
        long,
        id,
      ),
    );
    const form = await send(click(`tm:game:${id}:change`));
    expect((form as unknown as { type: number }).type).toBe(9);
    for (const field of inputs(form))
      expect(field.value?.length ?? 0).toBeLessThanOrEqual(
        field.max_length ?? 4000,
      );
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
      `tm:game:${id}:change`,
      `tm:game:${id}:cancel`,
      `tm:game:${id}:cancel-confirm`,
      "tm:game:t1:add",
    ]) {
      const reply = text(await send(click(customId, other, ["game"])));
      expect(reply).toContain("Next");
    }
    expect(
      text(
        await send(
          submit(`tm:game:${id}:change-submit`, { rinkname: "Mine" }, other),
        ),
      ),
    ).toContain("Next");
    expect(text(await added({}, other))).toContain("Next");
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

describe("A typed team name", () => {
  const seedOther = () =>
    inServer((sql) =>
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')"),
    );

  it("makes the pair when the Captain leads that team too", async () => {
    await seed();
    await seedOther();
    await added({ them: "red team" }, await leadBoth());
    expect((await games()).map((game) => game.team_id).sort()).toEqual([
      "t1",
      "t2",
    ]);
  });

  it("stays a name when the Captain does not lead that team", async () => {
    await seed();
    await seedOther();
    await added({ them: "Red Team" });
    const rows = await games();
    expect(rows.map((game) => game.team_id)).toEqual(["t1"]);
    expect(rows[0]?.opponent).toBe("Red Team");
  });
});

describe("A refused game form", () => {
  /** Presses the reply's "Open it again" and returns the form it opens. */
  const reopened = async (reply: string) => {
    const id = /tm:v:-:form:[0-9a-f-]{36}/.exec(reply)?.[0] as string;
    expect(id).toBeDefined();
    return text(await send(click(id)));
  };

  it("keeps what was typed in Add game", async () => {
    await seed();
    const form = await reopened(
      text(await added({ time: "quarter past 8", rinkname: "Rink 9" })),
    );
    expect(form).toContain("quarter past 8");
    expect(form).toContain("Rink 9");
  });
});
