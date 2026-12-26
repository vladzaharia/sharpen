import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLAYER_REMOVE, SERVER_PAUSED, WRITE_REFUSAL } from "../src/copy";
import type { Actor } from "../src/settings";
import { applyDisciplineAction, onTeam } from "../src/team/discipline";
import type { Who } from "../src/team/games";
import {
  addManualPlayer,
  REMOVE_ACCOUNT_REFUSAL,
  REMOVE_LEAGUE_REFUSAL,
  REMOVE_PLAYER_REFUSAL,
  removable,
  removeManualPlayer,
} from "../src/team/manual-player";
import { teamModule } from "../src/team/module";
import { playerKind } from "../src/team/positions";
import { ensureRoster, readRoster } from "../src/team/roster";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const playerId = "100000000000000005";
const captain = {
  user: { id: userId, username: "Skater" },
  roles: [teamRole, captainRole],
  permissions: "0",
};
const player = {
  user: { id: playerId, username: "Rookie" },
  roles: [teamRole],
  permissions: "0",
};
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) => run(state.storage.sql));

/** Teams on; Blue Team with a Captain, a player with no reply, and a roster player with no Discord. */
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
      ["nodisc", "Bea", ""],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name, number, origin) VALUES (?, ?, ?, ?)",
        id,
        name,
        id === "pl" ? "9" : "",
        "league",
      );
      if (discord)
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          discord,
          id,
          JSON.stringify(id === "cap" ? [teamRole, captainRole] : [teamRole]),
        );
    }
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'nodisc', 'test', 0)",
    );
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

let games = 0;
const game = (startsAt = nowSeconds() + DAY) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
    );
    return id;
  });

const click = (
  customId: string,
  who = captain,
  extra: { id?: string; values?: string[] } = {},
) =>
  interaction({
    ...(extra.id ? { id: extra.id } : {}),
    member: who,
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      ...(extra.values ? { values: extra.values } : {}),
    },
  });
const send = (request: ReturnType<typeof interaction>) =>
  workshop().handle(request);
const answerRows = () =>
  inServer((sql) =>
    sql
      .exec<{
        person_id: string;
        status: string;
        source: string;
        set_by: string;
      }>(
        "SELECT person_id, status, source, set_by FROM availability ORDER BY person_id",
      )
      .toArray(),
  );
// A Discord heading carries no trailing period.

const NOW = 1_800_000_000;
const who = (
  rank: "captain" | "alternate" | "player" | null,
  manager = false,
): Who => ({
  access: { manager },
  actorId: "actor",
  rank: (team) => (team === "t1" ? rank : "captain"),
});
const add = (
  sql: SqlStorage,
  by: Who,
  input: Partial<Parameters<typeof addManualPlayer>[3]> = {},
) =>
  addManualPlayer(sql, by, NOW, {
    teamId: "t1",
    name: "Pat Lee",
    jersey: "12",
    kind: "skater",
    ...input,
  });
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error as Error & { field?: string };
  }
  return null;
};
const manualRows = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string; name: string; number: string }>(
        "SELECT id, name, number FROM people WHERE origin = 'manual' ORDER BY id",
      )
      .toArray(),
  );

describe("add a player by hand", () => {
  it("creates the person, the place on the team and the team's kind", async () => {
    await seed();
    await inServer((sql) => {
      const added = add(sql, who("captain"), {
        name: "  Pat Lee ",
        jersey: "07",
        kind: "goalie",
      });
      expect(added).toMatchObject({
        name: "Pat Lee",
        jersey: "7",
        kind: "goalie",
      });
      expect(
        sql
          .exec(
            "SELECT 1 FROM team_players WHERE team_id = 't1' AND person_id = ?",
            added.personId,
          )
          .toArray(),
      ).toHaveLength(1);
      expect(playerKind(sql, added.personId, "t1")).toBe("goalie");
      expect(
        sql
          .exec(
            "SELECT source FROM player_kinds WHERE person_id = ?",
            added.personId,
          )
          .toArray(),
      ).toEqual([{ source: "ca" }]);
    });
  });

  it("checks the name, the jersey number and the kind", async () => {
    await seed();
    await inServer((sql) => {
      const by = who("alternate");
      expect(refusal(() => add(sql, by, { name: "   " }))?.field).toBe("name");
      expect(
        refusal(() => add(sql, by, { name: "I will kill you" }))?.field,
      ).toBe("name");
      expect(refusal(() => add(sql, by, { name: "x".repeat(61) }))?.field).toBe(
        "name",
      );
      expect(add(sql, by, { name: "x".repeat(60), jersey: "" }).jersey).toBe(
        "",
      );
      for (const jersey of ["100", "-1", "a", "1.5"])
        expect(refusal(() => add(sql, by, { name: "Jo", jersey }))?.field).toBe(
          "jersey",
        );
      expect(add(sql, by, { name: "Zero", jersey: "0" }).jersey).toBe("0");
      expect(
        refusal(() => add(sql, by, { name: "Jo", kind: "wing" }))?.field,
      ).toBe("kind");
    });
  });

  it("refuses a number another player of the team has, and names the player", async () => {
    await seed();
    await inServer((sql) => {
      const error = refusal(() =>
        add(sql, who("captain"), { name: "Newcomer", jersey: "9" }),
      );
      expect(error?.field).toBe("jersey");
      expect(error?.message).toContain("Rookie");
      expect(
        refusal(() =>
          add(sql, who("captain"), { name: "Newcomer", jersey: "10" }),
        ),
      ).toBeNull();
    });
  });

  it("refuses the same name unless the caller confirms", async () => {
    await seed();
    await inServer((sql) => {
      const by = who("captain");
      const error = refusal(() => add(sql, by, { name: "rookie", jersey: "" }));
      expect(error?.field).toBe("force");
      expect(error?.message).toContain("Rookie");
      expect(
        add(sql, by, { name: "rookie", jersey: "", confirm: true }).name,
      ).toBe("rookie");
    });
  });

  it("neither reveals nor attaches a same-name person on another team", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
      sql.exec(
        "INSERT INTO people (id, name, number, origin) VALUES ('sam', 'Sam Ray', '5', 'manual')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 'sam', 'test', 0)",
      );
      const added = add(sql, who("captain"), { name: "Sam Ray", jersey: "" });
      expect(added.personId).not.toBe("sam");
      expect(
        sql
          .exec(
            "SELECT 1 FROM team_players WHERE person_id = 'sam' AND team_id = 't1'",
          )
          .toArray(),
      ).toHaveLength(0);
      expect(
        sql.exec("SELECT 1 FROM people WHERE name = 'Sam Ray'").toArray(),
      ).toHaveLength(2);
    });
  });

  it("is for a Captain or Alternate of the team or a manager", async () => {
    await seed();
    await inServer((sql) => {
      const other: Who = {
        access: { manager: false },
        actorId: "x",
        rank: (t) => (t === "t1" ? null : "captain"),
      };
      expect(refusal(() => add(sql, who("player")))?.message).toContain(
        "Captain",
      );
      expect(refusal(() => add(sql, other))?.message).toContain("Captain");
      expect(refusal(() => add(sql, who(null)))).not.toBeNull();
      expect(
        refusal(() => add(sql, who(null, true), { name: "Boss Add" })),
      ).toBeNull();
    });
  });
});

describe("Add player in Discord", () => {
  const submit = (
    values: Record<string, string>,
    id = undefined as string | undefined,
    who = captain,
    game = "g1",
  ) =>
    interaction({
      ...(id ? { id } : {}),
      member: who,
      type: 5,
      message: { id: "100000000000000050", flags: 64 },
      data: {
        custom_id: `tm:game:t1:player-add-submit:${game}`,
        components: Object.entries(values).map(([custom_id, value]) => ({
          type: 18,
          component:
            custom_id === "pos"
              ? { type: 3, custom_id, values: [value] }
              : { type: 4, custom_id, value },
        })),
      },
    });

  it("is under Everything for the Captain, opens a modal, and adds once per delivery", async () => {
    await seed();
    const id = await game();
    const open = (await send(
      click(`tm:game:t1:player-add:${id}`),
    )) as unknown as { type: number; data: { title: string } };
    expect(open.type).toBe(9);
    expect(open.data.title).toBe("Add player");
    const form = submit(
      { name: "Pat Lee", jersey: "12", pos: "G" },
      "100000000000000777",
      captain,
      id,
    );
    const first = await send(form);
    expect(text(first)).toContain("is on the team");
    expect(text(first)).toContain(`tm:game:t1:player-pick:${id}`);
    await send(form);
    expect(await manualRows()).toHaveLength(1);
    expect(text(await send(click(`tm:game:t1:players:${id}.0`)))).toContain(
      "Pat Lee",
    );
  });

  it("refuses a player, keeps what was typed for Add anyway, and adds the same name when confirmed", async () => {
    await seed();
    const id = await game();
    expect(
      text(
        await send(
          submit({ name: "Zed", jersey: "", pos: "C" }, undefined, player, id),
        ),
      ),
    ).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
    expect(await manualRows()).toHaveLength(0);
    await send(click(`tm:game:t1:player-add:${id}`));
    const refused = text(
      await send(
        submit(
          { name: "Rookie", jersey: "", pos: "C" },
          undefined,
          captain,
          id,
        ),
      ),
    );
    expect(refused).toContain("already on the team");
    expect(refused).toContain("player-add-anyway");
    expect(await manualRows()).toHaveLength(0);
    expect(
      text(await send(click(`tm:game:t1:player-add-anyway:${id}`))),
    ).toContain("is on the team");
    expect(await manualRows()).toHaveLength(1);
  });

  it("is refused while the server is paused", async () => {
    await seed();
    const id = await game();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 1 }),
    );
    const reply = await send(
      submit({ name: "Pat Lee", jersey: "", pos: "C" }, undefined, captain, id),
    );
    expect(text(reply)).toContain(SERVER_PAUSED);
    expect(await manualRows()).toHaveLength(0);
  });

  it("is answered for and placed in the lineup like any player", async () => {
    await seed();
    const id = await game();
    await send(
      submit(
        { name: "Pat Lee", jersey: "12", pos: "G" },
        undefined,
        captain,
        id,
      ),
    );
    const [manual] = await manualRows();
    const pick = await send(
      click(`tm:game:${id}:for`, captain, { values: [manual?.id ?? ""] }),
    );
    expect(text(pick)).toContain("Pat Lee");
    await send(click(`tm:game:${id}:in:${manual?.id}`, captain));
    expect(await answerRows()).toContainEqual({
      person_id: manual?.id,
      status: "in",
      source: "ca",
      set_by: "cap",
    });
    const slots = await inServer((sql) =>
      ensureRoster(sql, id, "cap", NOW).slots.filter(
        (slot) => slot.personId === manual?.id,
      ),
    );
    expect(slots.map((slot) => slot.slot)).toEqual(["G1"]);
    expect(
      await inServer((sql) => readRoster(sql, id)?.slots.length),
    ).toBeGreaterThan(0);
  });
});

const managerRole = "100000000000000043";
const actorOf = (id: string, roles: string[]): Actor => ({
  id,
  name: "Someone",
  roles,
  permissions: "0",
});
const captainActor = actorOf(userId, [teamRole, captainRole]);
const playerActor = actorOf(playerId, [teamRole]);
const managerActor = actorOf("100000000000000077", [managerRole]);
const rivalActor = actorOf("100000000000000078", [captainRole]);

/** The web path: Teams on, a manager role, then the Workshop mutation the dashboard posts to. */
async function webSeed(on = true) {
  await seed();
  await runInDurableObject(workshop(), (_, state) => {
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      managerRoleIds: [managerRole],
    });
    state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
  });
}
const post = async (
  who: Actor,
  body: Record<string, unknown>,
  requestId: string = crypto.randomUUID(),
) => {
  const out = await workshop().submitTeam(who, { requestId, ...body });
  return "error" in out ? out.error : "";
};
const create = (extra: Record<string, unknown> = {}) => ({
  action: "player-create",
  teamId: "t1",
  name: "Pat Lee",
  jersey: "12",
  kind: "skater",
  ...extra,
});

describe("player-create on the web", () => {
  it("adds a player for a manager, once per request id", async () => {
    await webSeed();
    const id = crypto.randomUUID();
    expect(await post(managerActor, create(), id)).toBe("");
    expect(await post(managerActor, create(), id)).toBe("");
    expect(await manualRows()).toHaveLength(1);
    expect(
      await post(managerActor, create({ name: "Max Dee", jersey: "" })),
    ).toBe("");
    expect(await manualRows()).toHaveLength(2);
  });

  it("refuses a Captain, a plain player and the Captain of another team", async () => {
    await webSeed();
    for (const actor of [captainActor, playerActor, rivalActor])
      expect(await post(actor, create())).toBe("Only a manager can do this.");
    expect(await manualRows()).toHaveLength(0);
  });

  it("refuses while Teams is off", async () => {
    await webSeed(false);
    expect(await post(managerActor, create())).toBe("Teams are off.");
    expect(await manualRows()).toHaveLength(0);
  });

  it("refuses while the server is paused", async () => {
    await webSeed();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", 1),
    );
    expect(await post(managerActor, create())).toContain(SERVER_PAUSED);
    expect(await manualRows()).toHaveLength(0);
  });
});

describe("one rule for being on a team", () => {
  it("counts a hand-added player in suspensions and marks, not one merged away or on an archived team", async () => {
    await seed();
    const gameId = await game();
    await inServer((sql) => {
      const manager = who("player", true);
      const ctx = {
        sql,
        who: manager,
        personId: undefined,
        now: NOW,
        zone: "America/Los_Angeles",
      };
      expect(onTeam(sql, "nodisc", "t1")).toBe(true);
      expect(onTeam(sql, "nodisc", "t2")).toBe(false);
      const chosen = (payload: Record<string, unknown>) =>
        refusal(() => applyDisciplineAction(ctx, payload))?.message;
      expect(
        chosen({
          action: "susp-add",
          teamId: "t1",
          personId: "nodisc",
          date: "2030-01-01",
          games: 1,
        }),
      ).not.toBe("Choose a player on the team.");
      expect(
        chosen({
          action: "susp-game-mark",
          gameId,
          personId: "nodisc",
          state: "served",
        }),
      ).not.toBe("Choose a player on the team.");
      expect(
        chosen({
          action: "susp-add",
          teamId: "t1",
          personId: "nobody",
          date: "2030-01-01",
          games: 1,
        }),
      ).toBe("Choose a player on the team.");
      sql.exec("UPDATE people SET merged_into = 'pl' WHERE id = 'nodisc'");
      expect(onTeam(sql, "nodisc", "t1")).toBe(false);
      sql.exec("UPDATE people SET merged_into = NULL WHERE id = 'nodisc'");
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = 't1'");
      expect(onTeam(sql, "nodisc", "t1")).toBe(false);
    });
  });
});

describe("remove a player by hand", () => {
  const seedByHand = async () => {
    await seed();
    await inServer((sql) =>
      sql.exec("UPDATE people SET origin = 'manual' WHERE id = 'nodisc'"),
    );
  };
  const beaRows = () =>
    inServer((sql) => ({
      places: sql
        .exec("SELECT 1 FROM team_players WHERE person_id = 'nodisc'")
        .toArray().length,
      kinds: sql
        .exec("SELECT 1 FROM player_kinds WHERE person_id = 'nodisc'")
        .toArray().length,
      person: sql.exec("SELECT 1 FROM people WHERE id = 'nodisc'").toArray()
        .length,
    }));

  it("takes the place and the team's kind, keeps the person, clears upcoming answers and lineup places", async () => {
    await seedByHand();
    const soon = await game();
    const past = await game(nowSeconds() - DAY);
    await inServer((sql) => {
      saveKind(sql);
      for (const id of [soon, past])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'nodisc', 'in', 'ca', 'cap', 0, 0)",
          id,
        );
      ensureRoster(sql, soon, "cap", NOW);
    });
    await inServer((sql) => {
      expect(
        removeManualPlayer(sql, who("captain"), nowSeconds(), {
          teamId: "t1",
          personId: "nodisc",
        }),
      ).toEqual({ name: "Bea" });
    });
    expect(await beaRows()).toEqual({ places: 0, kinds: 0, person: 1 });
    const left = await inServer((sql) => ({
      answers: sql
        .exec<{ game_id: string }>(
          "SELECT game_id FROM availability WHERE person_id = 'nodisc'",
        )
        .toArray()
        .map((r) => r.game_id),
      slots: sql
        .exec("SELECT 1 FROM roster_slots WHERE person_id = 'nodisc'")
        .toArray().length,
    }));
    expect(left).toEqual({ answers: [past], slots: 0 });
  });

  it("clears the person's answers on the team's upcoming events and keeps the rest", async () => {
    await seedByHand();
    await inServer((sql) => {
      saveKind(sql);
      const event = (id: string, team: string, startsAt: number) =>
        sql.exec(
          "INSERT INTO team_events (id, team_id, title, starts_at, ends_at, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 'Skate', ?, ?, 'cap', 0, 'cap', 0)",
          id,
          team,
          startsAt,
          startsAt + 3600,
        );
      sql.exec("INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Other')");
      event("ev-soon", "t1", nowSeconds() + DAY);
      event("ev-past", "t1", nowSeconds() - DAY);
      event("ev-other", "t2", nowSeconds() + DAY);
      for (const id of ["ev-soon", "ev-past", "ev-other"])
        sql.exec(
          "INSERT INTO event_answers (event_id, person_id, status, set_at, version) VALUES (?, 'nodisc', 'in', 0, 0)",
          id,
        );
      removeManualPlayer(sql, who("captain"), nowSeconds(), {
        teamId: "t1",
        personId: "nodisc",
      });
      expect(
        sql
          .exec<{ event_id: string }>(
            "SELECT event_id FROM event_answers ORDER BY event_id",
          )
          .toArray()
          .map((r) => r.event_id),
      ).toEqual(["ev-other", "ev-past"]);
    });
  });

  it("clears answers and lineup places only for scheduled future games; other games keep the person's name", async () => {
    await seedByHand();
    const live = await game();
    const done = await game();
    const old = await game(nowSeconds() - DAY);
    await inServer((sql) => {
      saveKind(sql);
      sql.exec("UPDATE games SET status = 'postponed' WHERE id = ?", live);
      sql.exec("UPDATE games SET status = 'final' WHERE id = ?", done);
      for (const id of [live, done, old])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'nodisc', 'in', 'ca', 'cap', 0, 0)",
          id,
        );
      for (const id of [live, done]) ensureRoster(sql, id, "cap", NOW);
      sql.exec(
        "UPDATE roster_slots SET person_id = 'nodisc' WHERE game_id IN (?, ?) AND rowid IN (SELECT MIN(rowid) FROM roster_slots GROUP BY game_id)",
        live,
        done,
      );
      sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, 'nodisc', 'here', 'roll-call', 'cap', 0)",
        old,
      );
      sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, person_id, sheet_name, period, class, source, entered_by, created_at) VALUES ('pen1', ?, 't1', 'nodisc', 'Bea', '1', 'minor', 'ca', 'cap', 0)",
        old,
      );
      sql.exec(
        "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at) VALUES (?, 'mvp', 'nodisc', 'cap', 0)",
        old,
      );
      removeManualPlayer(sql, who("captain"), nowSeconds(), {
        teamId: "t1",
        personId: "nodisc",
      });
    });
    const kept = await inServer((sql) => ({
      answers: sql
        .exec("SELECT 1 FROM availability WHERE person_id = 'nodisc'")
        .toArray().length,
      slots: sql
        .exec("SELECT 1 FROM roster_slots WHERE person_id = 'nodisc'")
        .toArray().length,
      attended: sql
        .exec("SELECT 1 FROM attendance WHERE person_id = 'nodisc'")
        .toArray().length,
      penalties: sql
        .exec("SELECT 1 FROM penalties WHERE person_id = 'nodisc'")
        .toArray().length,
      mvp: sql
        .exec("SELECT 1 FROM game_awards WHERE person_id = 'nodisc'")
        .toArray().length,
      name: sql
        .exec<{ name: string }>("SELECT name FROM people WHERE id = 'nodisc'")
        .one().name,
    }));
    expect(kept).toEqual({
      answers: 3,
      slots: 2,
      attended: 1,
      penalties: 1,
      mvp: 1,
      name: "Bea",
    });
  });

  it("refuses a league player who has no account, and removable says no", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("UPDATE people SET origin = 'league' WHERE id = 'nodisc'");
      expect(removable(sql, "t1", "nodisc")).toBe(false);
      expect(
        refusal(() =>
          removeManualPlayer(sql, who("captain"), NOW, {
            teamId: "t1",
            personId: "nodisc",
          }),
        )?.message,
      ).toBe(REMOVE_LEAGUE_REFUSAL);
      expect(
        sql
          .exec("SELECT 1 FROM team_players WHERE person_id = 'nodisc'")
          .toArray().length,
      ).toBe(1);
    });
  });

  it("is for a Captain, an Alternate or a manager of the team, and never for an account", async () => {
    await seedByHand();
    await inServer((sql) => {
      const go = (by: Who, personId = "nodisc") =>
        refusal(() =>
          removeManualPlayer(sql, by, NOW, { teamId: "t1", personId }),
        )?.message;
      expect(go(who("player"))).toBe(REMOVE_PLAYER_REFUSAL);
      expect(go(who(null))).toBe(REMOVE_PLAYER_REFUSAL);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'pl', 'test', 0)",
      );
      expect(go(who("captain"), "pl")).toBe(REMOVE_ACCOUNT_REFUSAL);
      expect(go(who("captain"), "cap")).toBe(
        "That player is not on this team.",
      );
      expect(go(who(null, true))).toBeUndefined();
    });
  });

  it("goes through the dashboard for a manager, once per request, and refuses a player and another team's Captain", async () => {
    await webSeed();
    await inServer((sql) =>
      sql.exec("UPDATE people SET origin = 'manual' WHERE id = 'nodisc'"),
    );
    const request = crypto.randomUUID();
    const body = { action: "player-remove", teamId: "t1", personId: "nodisc" };
    for (const by of [playerActor, rivalActor, captainActor])
      expect(await post(by, body)).toBe("Only a manager can do this.");
    expect((await beaRows()).places).toBe(1);
    expect(await post(managerActor, body, request)).toBe("");
    expect(await beaRows()).toMatchObject({ places: 0, person: 1 });
    expect(await post(managerActor, body, request)).toBe("");
  });

  it("is on the Answer for panel with a confirmation, once per delivery, and not while paused", async () => {
    await seedByHand();
    const id = await game();
    const pick = await send(
      click(`tm:game:${id}:for`, captain, { values: ["nodisc"] }),
    );
    expect(text(pick)).toContain(`player-remove:nodisc`);
    expect(text(pick)).toContain(PLAYER_REMOVE);
    const ask = text(await send(click(`tm:game:${id}:player-remove:nodisc`)));
    expect(ask).toContain("Take Bea off the team?");
    expect(ask).toContain(`player-remove-yes:nodisc`);
    expect((await beaRows()).places).toBe(1);
    const yes = click(`tm:game:${id}:player-remove-yes:nodisc`, captain, {
      id: "100000000000000099",
    });
    expect(text(await send(yes))).toContain("Bea removed");
    await send(yes);
    expect(await beaRows()).toEqual({ places: 0, kinds: 0, person: 1 });
    // A player and the account holder have no such control.
    const account = text(
      await send(click(`tm:game:${id}:for`, captain, { values: ["pl"] })),
    );
    expect(account).not.toContain("player-remove");
  });

  it("is refused for a plain player and while the server is paused", async () => {
    await seedByHand();
    const id = await game();
    const asked = text(
      await send(click(`tm:game:${id}:player-remove-yes:nodisc`, player)),
    );
    expect(asked).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 1 }),
    );
    const paused = text(
      await send(click(`tm:game:${id}:player-remove-yes:nodisc`)),
    );
    expect(paused).toContain(SERVER_PAUSED);
    expect((await beaRows()).places).toBe(1);
  });

  it("gives a manager who is not a Captain no Add player button in Discord", async () => {
    await seedByHand();
    const id = await game();
    const manager = {
      user: { id: "100000000000000077", username: "Boss" },
      roles: [managerRole],
      permissions: "0",
    };
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        managerRoleIds: [managerRole],
      });
    });
    const tab = text(await send(click(`tm:game:${id}:manage`, manager)));
    expect(tab).not.toContain("player-add");
  });
});

describe("Players in Discord", () => {
  it("reaches everybody past 25 players, and names who has no Discord", async () => {
    await seed();
    const id = await game();
    await inServer((sql) => {
      for (let n = 10; n < 40; n++) {
        sql.exec(
          "INSERT INTO people (id, name, number, origin) VALUES (?, ?, '', 'league')",
          `x${n}`,
          `Skater${n}`,
        );
        sql.exec(
          "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', ?, 'test', 0)",
          `x${n}`,
        );
      }
    });
    const first = text(await send(click(`tm:game:t1:players:${id}.0`)));
    expect(first).toContain("33 on the team");
    expect(first).toContain(`tm:game:t1:players:${id}.25`);
    expect(first).not.toContain('"value":"x39"');
    const next = text(await send(click(`tm:game:t1:players:${id}.25`)));
    expect(next).toContain('"value":"x39"');
    const bea = text(
      await send(
        click(`tm:game:t1:player-pick:${id}`, captain, { values: ["nodisc"] }),
      ),
    );
    expect(bea).toContain("Bea");
    // A league player with no account leaves by the league, not by this button.
    expect(bea).not.toContain("player-remove");
    await inServer((sql) =>
      sql.exec("UPDATE people SET origin = 'manual' WHERE id = 'nodisc'"),
    );
    expect(
      text(
        await send(
          click(`tm:game:t1:player-pick:${id}`, captain, {
            values: ["nodisc"],
          }),
        ),
      ),
    ).toContain(`player-remove:nodisc`);
  });

  it("opens from Everything for a Captain only", async () => {
    await seed();
    const id = await game();
    const chosen = (who: typeof captain) =>
      send(click("tm:me:x:open-view", who, { values: ["players"] }));
    expect(text(await chosen(captain))).toContain(
      `tm:game:t1:player-pick:${id}`,
    );
    expect(text(await chosen(player))).not.toContain("player-add");
  });

  it("never takes a Captain off, and shows a plain player nothing", async () => {
    await seed();
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'cap', 'test', 0)",
      ),
    );
    const id = await game();
    const own = text(
      await send(
        click(`tm:game:t1:player-pick:${id}`, captain, { values: ["cap"] }),
      ),
    );
    expect(own).not.toContain("player-remove");
    expect(
      text(await send(click(`tm:game:${id}:player-remove-yes:cap`))),
    ).toContain(REMOVE_ACCOUNT_REFUSAL.replace(/\.$/, ""));
    expect(await inServer((sql) => onTeam(sql, "cap", "t1"))).toBeTruthy();
    const list = text(await send(click(`tm:game:t1:players:${id}.0`, player)));
    expect(list).not.toContain("Bea");
  });
});

const saveKind = (sql: SqlStorage) =>
  sql.exec(
    "INSERT OR REPLACE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('nodisc', 't1', 'skater', 'ca', 'cap', 0)",
  );
