import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { alertRef, detectAlerts } from "../src/team/alerts";
import { autoPublish } from "../src/team/auto-publish";
import { answer } from "../src/team/availability";
import { cardMessage } from "../src/team/card";
import { teamModule } from "../src/team/module";
import { saveRanking } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import { readRoster } from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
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
const member = (id: string, name: string, captain = false) => ({
  user: { id, username: name },
  roles: captain ? [teamRole, captainRole] : [teamRole],
  permissions: "0",
});
const captain = member(userId, "Skater", true);
const captain2 = member("100000000000000007", "Kim", true);
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

type Ranks = Partial<Record<"C" | "W" | "D" | "G", number>>;
const C: Ranks = { C: 1, W: 2 };
const W: Ranks = { W: 1, C: 2 };
const D: Ranks = { D: 1 };
const G: Ranks = { G: 1 };
let people = 0;
const discordOf = (id: string) =>
  `1000000000000002${String(Number(id.slice(1))).padStart(2, "0")}`;

/** Teams on; Blue Team with two Captains and the template given. Quiet hours are well away from now. */
async function seed(shape = { max_lines: 3, max_pairs: 2, goalies: 1 }) {
  const hour = (n: number) =>
    `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [id, name, discord] of [
      ["cap", "Skater", userId],
      ["cap2", "Kim", captain2.user.id],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify([teamRole, captainRole]),
      );
    }
    saveGameSettings(sql, "t1", shape);
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { state: "on", quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

/** Players with their first-choice positions, each answering In in order. */
const players = (gameId: string, ...ranks: Ranks[]) =>
  inServer((sql) =>
    ranks.map((rank, n) => {
      const id = `p${++people}`;
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        `Player ${people}`,
        String(people),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discordOf(id),
        id,
        JSON.stringify([teamRole]),
      );
      saveRanking(
        sql,
        id,
        { C: null, W: null, D: null, G: null, ...rank },
        "self",
        id,
      );
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
         VALUES (?, ?, 'in', 'card', ?, ?, ?)`,
        gameId,
        id,
        id,
        n,
        n,
      );
      return id;
    }),
  );

/** One answer through the real answer path, so the roster hears it in the same transaction. */
const reply = (gameId: string, personId: string, status: "in" | "out") =>
  inServer((sql) =>
    answer(
      sql,
      { personId, rank: () => "player", onTeam: () => true },
      nowSeconds(),
      { gameId, status },
    ),
  );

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
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(id),
      channelId,
      (startsAt + 3600) * 1000,
      id,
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
const send = async (request: ReturnType<typeof interaction>) =>
  text(await workshop().handle(request));
const roster = (gameId: string) => inServer((sql) => readRoster(sql, gameId));
const slotOf = async (gameId: string, personId: string) =>
  (await roster(gameId))?.slots.find((s) => s.personId === personId)?.slot;
const _post = (gameId: string) =>
  inServer((sql) =>
    sql
      .exec<{ revision: number; repost: number }>(
        "SELECT revision, repost FROM posts WHERE id = ?",
        cardPostId(gameId),
      )
      .one(),
  );
const _card = (gameId: string) =>
  inServer((sql, core) =>
    text(
      cardMessage(
        core,
        sql
          .exec(
            "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?",
            gameId,
          )
          .one() as never,
        nowSeconds(),
      ),
    ),
  );
const open = async (gameId: string) => {
  await send(click(`tm:game:${gameId}:lineup`));
  return (await roster(gameId))?.revision ?? -1;
};
/** Move… then Move to…, at the revision the tab showed. */
const _move = async (
  gameId: string,
  from: string,
  to: string,
  revision: number,
  who = captain,
) => {
  await send(
    click(`tm:game:${gameId}:move:${revision}`, who, {
      values: [from.toLowerCase()],
    }),
  );
  return send(
    click(`tm:game:${gameId}:move-to:${revision}`, who, {
      values: [to.toLowerCase()],
    }),
  );
};
const publish = async (gameId: string, action = "publish", id?: string) =>
  send(
    click(
      `tm:game:${gameId}:${action}:${(await roster(gameId))?.revision}`,
      captain,
      id ? { id } : {},
    ),
  );
const full = [C, W, W, C, W, W, D, D, D, D, G];
// One line, two pairs and a goalie: eight places, so ten players leave two spares.
const small = { max_lines: 1, max_pairs: 2, goalies: 1 };
const tenth = [C, W, W, D, D, D, D, G, W, W];
const press = (gameId: string, action: string, who = captain, id?: string) =>
  send(click(`tm:game:${gameId}:${action}`, who, id ? { id } : {}));
const playerOf = (id: string) => member(discordOf(id), `Player ${id.slice(1)}`);
const notices = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string; next_attempt: number }>(
        "SELECT id, next_attempt FROM notices WHERE id LIKE '%:lineup:%' ORDER BY id",
      )
      .toArray(),
  );
const alerts = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string; kind: string; resolved_at: number | null }>(
        "SELECT id, kind, resolved_at FROM ca_alerts WHERE kind LIKE 'late-%' ORDER BY id",
      )
      .toArray(),
  );
const detect = () => inServer((_, core) => detectAlerts(core, nowSeconds()));
const slotArg = (slot: string) =>
  slot.startsWith("L")
    ? `line-${slot[1]}`
    : slot.startsWith("P")
      ? `pair-${slot[1]}`
      : "g";

describe("staged edits and Update Lineup", () => {
  it("tells each affected player once however many updates ran", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    await reply(g, ids[0] as string, "out");
    await reply(g, ids[1] as string, "out");
    expect(await notices()).toEqual([]);
    await publish(g, "update");
    expect(await notices()).toHaveLength(2);
    await reply(g, ids[2] as string, "out");
    await publish(g, "update");
    const rows = await notices();
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    // Held back for the debounce, not sent at once.
    for (const row of rows)
      expect(row.next_attempt).toBeGreaterThan(Date.now());
    expect((await roster(g))?.publishes).toBe(3);
  });

  it("refuses an update from a stale view when another Captain changed the lineup", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    const stale = (await roster(g))?.revision ?? -1;
    await reply(g, ids[0] as string, "out");
    await send(
      click(`tm:game:${g}:rebuild-confirm:${(await roster(g))?.revision}`),
    );
    const body = await send(
      click(
        `tm:game:${g}:update:${stale}`,
        member(captain2.user.id, "Kim", true),
      ),
    );
    expect(body).toContain("Lineup changed by Skater");
    expect((await roster(g))?.publishes).toBe(1);
  });
});

describe("drop out after publish", () => {
  it("asks first, leaves the place open and alerts the Captains without telling players", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const who = ids[1] as string;
    const was = (await slotOf(g, who)) as string;
    const asked = await send(click(`tm:game:${g}:out`, playerOf(who)));
    expect(asked).toContain("Drop out of the lineup?");
    expect(asked).toContain(`tm:game:${g}:drop:out`);
    expect(asked).toContain(`tm:game:${g}:in`);
    expect(await slotOf(g, who)).toBe(was);
    // Stay In changes nothing.
    await send(click(`tm:game:${g}:in`, playerOf(who)));
    expect(await slotOf(g, who)).toBe(was);
    await send(
      click(`tm:game:${g}:drop:out`, playerOf(who), {
        id: "300000000000000001",
      }),
    );
    await send(
      click(`tm:game:${g}:drop:out`, playerOf(who), {
        id: "300000000000000001",
      }),
    );
    expect(
      (await roster(g))?.slots.find((s) => s.slot === was)?.personId,
    ).toBeNull();
    await detect();
    await detect();
    const raised = await alerts();
    expect(raised.map((a) => a.kind)).toEqual(["late-out"]);
    expect(await notices()).toEqual([]);
    const tab = await send(click(`tm:game:${g}:lineup`));
    expect(tab).toContain("Open");
    expect(tab).toContain("1 change not published");
  });

  it("Move In fills the place from the spares and publishes in one tap, once", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const who = ids[1] as string;
    const was = (await slotOf(g, who)) as string;
    await reply(g, who, "out");
    await detect();
    const [alert] = await alerts();
    const press1 = () =>
      send(
        click(
          `tm:alert:${alertRef(alert?.id as string)}:apply:${slotArg(was)}`,
          captain,
          { id: "300000000000000002" },
        ),
      );
    expect(await press1()).toContain("Lineup updated");
    await press1();
    const r = await roster(g);
    expect(r?.publishes).toBe(2);
    expect(r?.slots.find((s) => s.slot === was)?.personId).toBeTruthy();
    await detect();
    expect((await alerts())[0]?.resolved_at).not.toBeNull();
    // The spare moved in and the player who left hear of it, once each.
    expect(await notices()).toHaveLength(2);
  });

  it("raises a late In alert, and Add as Spare and Keep Off deal with it", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await open(g);
    await publish(g);
    const [late, other] = await players(g, C, C);
    await inServer((sql) =>
      sql.exec(
        "DELETE FROM availability WHERE person_id IN (?, ?)",
        late,
        other,
      ),
    );
    await reply(g, late as string, "in");
    await reply(g, other as string, "in");
    await detect();
    const raised = await alerts();
    expect(raised.map((a) => a.kind)).toEqual(["late-in", "late-in"]);
    const act = (index: number, action: string) =>
      send(
        click(`tm:alert:${alertRef(raised[index]?.id as string)}:${action}`),
      );
    await act(0, "add-spare");
    await act(1, "keep-off");
    const r = await roster(g);
    expect(r?.slots.find((s) => s.personId === late)?.slot).toBe("S1");
    expect(r?.slots.find((s) => s.personId === other)?.slot).toBe("SC1");
    await detect();
    expect((await alerts()).every((a) => a.resolved_at !== null)).toBe(true);
    const mine = await send(
      click(`tm:game:${g}:in`, playerOf(other as string)),
    );
    expect(mine).toContain("Lineup is full");
  });
});

describe("over the maximum", () => {
  it("suggests scratches, spares first, and Apply or Choose applies them", async () => {
    await seed(small);
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { min_dressed: 4, max_dressed: 8 }),
    );
    const g = await game();
    await players(g, ...tenth);
    const tab = await send(click(`tm:game:${g}:lineup`));
    expect(tab).toContain("2 more than the 8 allowed");
    expect(tab).toContain(`tm:game:${g}:scratch:`);
    const r = await roster(g);
    const spares =
      r?.slots.filter((s) => s.slot.startsWith("S") && s.personId) ?? [];
    expect(spares).toHaveLength(2);
    await press(g, `scratch:${r?.revision}`);
    const after = await roster(g);
    expect(
      after?.slots.filter((s) => s.slot.startsWith("SC") && s.personId),
    ).toHaveLength(2);
    expect(
      after?.slots
        .filter((s) => s.slot.startsWith("SC"))
        .map((s) => s.personId)
        .sort(),
    ).toEqual(spares.map((s) => s.personId).sort());
    expect(await send(click(`tm:game:${g}:lineup`))).not.toContain(
      "more than the",
    );
  });

  it("scratches the players picked under Choose", async () => {
    await seed(small);
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { min_dressed: 4, max_dressed: 9 }),
    );
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    const target = (await slotOf(g, ids[0] as string)) as string;
    await send(
      click(
        `tm:game:${g}:scratch-pick:${(await roster(g))?.revision}`,
        captain,
        {
          values: [target.toLowerCase()],
        },
      ),
    );
    expect(
      (await roster(g))?.slots.find((s) => s.personId === ids[0])?.slot,
    ).toBe("SC1");
  });
});

describe("automatic publish", () => {
  const setMinutes = (minutes: number | null) =>
    inServer((sql) =>
      saveGameSettings(sql, "t1", { roster_publish_minutes: minutes }),
    );
  const auto = () => inServer((_, core) => autoPublish(core, nowSeconds()));

  it("publishes once, only when the team opted in and the time has come", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await open(g);
    expect(await auto()).toBe(0);
    await setMinutes(60);
    expect(await auto()).toBe(0);
    await setMinutes(1500);
    expect(await auto()).toBe(1);
    expect(await auto()).toBe(0);
    const r = await roster(g);
    expect(r?.state).toBe("published");
    expect(r?.publishes).toBe(1);
    expect(r?.publishedBy).toBe("auto");
    // Staged edits after it are never published by themselves.
    await reply(g, r?.slots.find((s) => s.personId)?.personId as string, "out");
    expect(await auto()).toBe(0);
    expect((await roster(g))?.publishes).toBe(1);
  });

  it("leaves a team that did not opt in alone, and survives a restart", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    await open(g);
    expect(await auto()).toBe(0);
    expect((await roster(g))?.state).toBe("draft");
    await setMinutes(1500);
    await evictDurableObject(workshop());
    expect(await auto()).toBe(1);
    expect((await roster(g))?.state).toBe("published");
  });

  it("waits for the first player In, and for the season to start", async () => {
    await seed();
    await setMinutes(1500);
    const empty = await game();
    expect(await auto()).toBe(0);
    expect((await roster(empty))?.state).not.toBe("published");
    const g = await game();
    await players(g, ...full);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7' WHERE id = ?",
        g,
      );
    });
    expect(await auto()).toBe(0);
    expect(await roster(g)).toBeNull();
    expect(await notices()).toEqual([]);
  });
});

describe("before the season starts, and with teams off", () => {
  it("queues no Lineup changed DM for a game of a season that has not started", async () => {
    await seed();
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7' WHERE id = ?",
        g,
      );
    });
    await reply(g, ids[0] as string, "out");
    await publish(g, "update");
    expect(await notices()).toEqual([]);
  });

  it("is not enabled when teams are off", async () => {
    await seed();
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<{ team: object }>("settings");
      state.storage.kv.put("settings", { ...stored, team: { state: "off" } });
    });
    expect(await inServer((_, core) => teamModule.enabled(core))).toBe(false);
  });
});
