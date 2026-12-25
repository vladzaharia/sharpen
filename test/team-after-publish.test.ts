import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { moduleWake } from "../src/core/delivery";
import type { Core, Module, Post } from "../src/core/module";
import {
  ALERT_POSTS,
  alertRef,
  claimAlert,
  detectAlerts,
} from "../src/team/alerts";
import { autoPublish, autoPublishWakes } from "../src/team/auto-publish";
import { answer, answerOf } from "../src/team/availability";
import { cardMessage } from "../src/team/card";
import { applyDisciplineAction } from "../src/team/discipline";
import type { Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { noticeReady } from "../src/team/nudges";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import { fillFor, readRoster } from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import {
  channelId,
  guildId,
  interaction,
  turnTeamsOff,
  userId,
  workshop,
} from "./helpers";
import { expectLogs, outbound } from "./setup";
import { fakeDrawing } from "./support/drawing";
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
      team: { quietStart: hour(3), quietEnd: hour(4) },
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
      savePositions(
        sql,
        id,
        {
          kind: rank.G === 1 ? "goalie" : "skater",
          C: null,
          W: null,
          D: null,
          ...rank,
        },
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
) =>
  send(
    interaction({
      type: 5,
      member: who,
      data: {
        custom_id: `tm:game:${gameId}:swap-submit:${revision}`,
        components: [
          ["one", from.toLowerCase()],
          ["two", to.toLowerCase()],
        ].map(([id, value]) => ({
          type: 18,
          component: { type: 3, custom_id: id, values: [value] },
        })),
      },
    } as never),
  );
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
/** The alert's message as the Captains thread shows it. */
const rendered = (alertId: string) =>
  inServer((_, core) =>
    text(ALERT_POSTS["ca-alert"].render(core, { id: `ca:${alertId}` } as Post)),
  );
const moveIdOf = async (alertId: string) =>
  /tm:alert:[0-9a-f]{16}:apply:[0-9a-z._-]+/.exec(await rendered(alertId))?.[0];
/** The rows of a message's text, without the mention row. */
const rowsOf = (body: string) =>
  [...body.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)]
    .flatMap((m) => (JSON.parse(`"${m[1]}"`) as string).split("\n"))
    .filter((row) => !row.startsWith("<@"))
    .map((row) => row.replace(/^## /, ""));
const shown = (row: string) =>
  row.replace(/<a?:\w+:\d+>/g, "E").replace(/<t:\d+:\w>/g, "00:00 PM").length;
const suggestion = (alertId: string) =>
  inServer(
    (sql) =>
      (
        JSON.parse(
          sql
            .exec<{ detail: string }>(
              "SELECT detail FROM ca_alerts WHERE id = ?",
              alertId,
            )
            .one().detail,
        ) as { suggest?: { personId: string; slot: string } }
      ).suggest,
  );
const pressId = (customId: string, who = captain, id?: string) =>
  send(click(customId, who, id ? { id } : {}));
const kinds = (kind: string) =>
  inServer((sql) =>
    sql
      .exec<{ id: string; resolved_at: number | null }>(
        "SELECT id, resolved_at FROM ca_alerts WHERE kind = ? ORDER BY id",
        kind,
      )
      .toArray(),
  );

describe("staged edits and Update lineup", () => {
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
      expect(row.next_attempt).toBe((nowSeconds() + 300) * 1000);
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
    expect(body).toContain("Already sent");
  });
});

describe("drop out after publish", () => {
  it("Discord and the Player app give the same refusal and write the same rows", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const [a, b] = [ids[1] as string, ids[2] as string];
    const viaApp = (who: string, confirmed?: boolean) =>
      workshop().playerAction(
        {
          id: discordOf(who),
          name: who,
          roles: [teamRole],
          permissions: "0",
        },
        {
          requestId: crypto.randomUUID(),
          action: "answer",
          gameId: g,
          status: "out",
          ...(confirmed ? { confirmed: true } : {}),
        },
      );
    const rows = (who: string) =>
      inServer((sql) => ({
        status: answerOf(sql, g, who)?.status,
        spot: readRoster(sql, g)?.slots.find((s) => s.personId === who)?.slot,
      }));
    const before = await _post(g);
    const asked = await send(click(`tm:game:${g}:out`, playerOf(a)));
    const refused = await viaApp(b);
    expect(asked).toMatch(/Drop out[^"]*\?/);
    expect(refused).toMatchObject({ error: "Drop out of the lineup?" });
    expect((await _post(g)).revision).toBe(before.revision);
    expect((await rows(a)).status).toBe("in");
    expect((await rows(b)).status).toBe("in");
    await send(click(`tm:game:${g}:drop:out`, playerOf(a)));
    await viaApp(b, true);
    const [ra, rb] = [await rows(a), await rows(b)];
    expect(ra.status).toBe("out");
    expect(rb.status).toBe(ra.status);
    expect((await _post(g)).revision).toBe(before.revision + 2);
  });

  it("asks first, leaves the place open and alerts the Captains without telling players", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const who = ids[1] as string;
    const was = (await slotOf(g, who)) as string;
    const asked = await send(click(`tm:game:${g}:out`, playerOf(who)));
    expect(asked).toMatch(/Drop out[^"]*\?/);
    expect(asked).toContain(`tm:game:${g}:drop:out`);
    expect(asked).toContain(`tm:game:${g}:in`);
    expect(await slotOf(g, who)).toBe(was);
    // Stay in changes nothing.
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
    const id = (await moveIdOf(alert?.id as string)) as string;
    expect(id).toContain(`:apply:line-1.`);
    const press1 = () => pressId(id, captain, "300000000000000002");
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

  it("raises a late In alert, and Add as spare and Keep off deal with it", async () => {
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
    const ask = () => send(click(`tm:game:${g}:in`, playerOf(other as string)));
    // Kept off is still a draft: he hears of it from the published lineup only.
    expect(await ask()).not.toContain("Lineup is full");
    await publish(g);
    expect(await ask()).toContain("Lineup is full");
  });
});

describe("over the maximum", () => {
  it("suggests scratches, the latest answers first, and Apply or Choose applies them", async () => {
    await seed(small);
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { min_dressed: 4, max_skaters: 7 }),
    );
    const g = await game();
    await players(g, ...tenth);
    const tab = await send(click(`tm:game:${g}:lineup`));
    expect(tab).toContain("9 on the sheet for");
    expect(tab).toContain("the league takes 7. Who sits?");
    expect(tab).toContain(`tm:game:${g}:sit:`);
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

  it("takes out the suggested players in one press", async () => {
    await seed(small);
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { min_dressed: 4, max_skaters: 8 }),
    );
    const g = await game();
    const _ids = await players(g, ...tenth);
    await open(g);
    await send(
      click(`tm:game:${g}:scratch:${(await roster(g))?.revision}`, captain),
    );
    expect((await roster(g))?.slots.some((s) => s.slot === "SC1")).toBe(true);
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
      turnTeamsOff(state.storage);
    });
    expect(await inServer((_, core) => teamModule.enabled(core))).toBe(false);
  });
});

describe("late alerts", () => {
  const lateOuts = async () =>
    (await alerts()).filter((a) => a.kind === "late-out");

  it("Move In on one late out publishes only that fill, and the other stays open until its place is filled", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const [a, b] = [ids[1] as string, ids[4] as string];
    const [holeA, holeB] = [
      (await slotOf(g, a)) as string,
      (await slotOf(g, b)) as string,
    ];
    await reply(g, a, "out");
    await reply(g, b, "out");
    await detect();
    const [first, second] = await lateOuts();
    // One player per alert: the two offers never name the same spare.
    const [offerA, offerB] = [
      await suggestion(first?.id as string),
      await suggestion(second?.id as string),
    ];
    expect(offerA?.slot).toBe(holeA);
    expect(offerB?.slot).toBe(holeB);
    expect(offerA?.personId).not.toBe(offerB?.personId);
    const before = rowsOf(await rendered(first?.id as string));
    expect(before.some((row) => row.includes("Dropped out"))).toBe(true);
    expect(before.some((row) => row.includes("Spare"))).toBe(true);
    expect(before.some((row) => /Moves to .*Line 1 wing/.test(row))).toBe(true);
    for (const row of before) expect(shown(row), row).toBeLessThan(40);

    expect(
      await pressId((await moveIdOf(first?.id as string)) as string),
    ).toContain("Lineup updated");
    const r = await roster(g);
    expect(r?.publishes).toBe(2);
    // Only the fill went out: B still stands where the players were last told.
    expect(r?.publishedSlots?.find((s) => s.slot === holeA)?.personId).toBe(
      offerA?.personId,
    );
    expect(r?.publishedSlots?.find((s) => s.slot === holeB)?.personId).toBe(b);
    expect(r?.slots.find((s) => s.slot === holeB)?.personId).toBeNull();
    await detect();
    let now = await lateOuts();
    expect(now[0]?.resolved_at).not.toBeNull();
    expect(now[1]?.resolved_at).toBeNull();
    const done = rowsOf(await rendered(first?.id as string));
    expect(done[0]).toContain("roster_full");
    expect(done[0]).toContain("Late out filled · vs Wolves");
    expect(done.some((row) => row.includes("Moved Player in"))).toBe(true);
    for (const row of done) expect(shown(row), row).toBeLessThan(40);

    // A full Update with the place still open does not clear its alert.
    await publish(g, "update");
    await detect();
    now = await lateOuts();
    expect(now[1]?.resolved_at).toBeNull();
    expect(
      await pressId((await moveIdOf(second?.id as string)) as string),
    ).toContain("Lineup updated");
    await detect();
    expect((await lateOuts()).every((x) => x.resolved_at !== null)).toBe(true);
    expect(
      (await roster(g))?.slots.find((s) => s.slot === holeB)?.personId,
    ).toBe(offerB?.personId);
  });

  it("names one player, refuses a press from a lineup that moved on and offers it again", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth.slice(0, 9));
    await open(g);
    await publish(g);
    await reply(g, ids[1] as string, "out");
    await reply(g, ids[2] as string, "out");
    await detect();
    const [first, second] = await lateOuts();
    // One spare, two places: only one alert offers them.
    const moves = [
      await moveIdOf(first?.id as string),
      await moveIdOf(second?.id as string),
    ];
    expect(moves.filter(Boolean)).toHaveLength(1);
    const offered = (moves[0] ? first : second)?.id as string;
    const stale = (moves[0] ?? moves[1]) as string;
    const spare = (await suggestion(offered))?.personId;
    // A player is refused.
    expect(await pressId(stale, playerOf(ids[3] as string))).toContain(
      "Captains and Alternates only",
    );
    await reply(g, ids[0] as string, "out");
    const body = await pressId(stale);
    expect(body).toContain("Lineup changed");
    expect((await roster(g))?.publishes).toBe(1);
    const fresh = await moveIdOf(offered);
    expect(fresh).toBeDefined();
    expect(fresh).not.toBe(stale);
    expect((await suggestion(offered))?.personId).toBe(spare);
    expect(await pressId(fresh as string)).toContain("Lineup updated");
    const r = await roster(g);
    expect(r?.publishes).toBe(2);
    expect(r?.slots.find((s) => s.personId === spare)?.slot).toBe(
      (await suggestion(offered))?.slot,
    );
  });

  it("never fills a goal with a Skater, and a goalie hole raises one alert", async () => {
    await seed(small);
    const g = await game();
    // Goalie 3rd was a goal candidate before Skater or Goalie; it is now a Skater, never offered for the goal.
    const ids = await players(g, C, W, W, D, D, D, D, G, W, { W: 1, G: 3 });
    await open(g);
    await publish(g);
    const goalie = ids[7] as string;
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES (?, ?, 'in', 'on_time', 'card', ?, 0)",
        g,
        goalie,
        goalie,
      ),
    );
    await reply(g, goalie, "out");
    await detect();
    expect(await kinds("goalie-out")).toHaveLength(1);
    expect(await lateOuts()).toEqual([]);
    expect(
      await inServer(
        (sql) =>
          fillFor(sql, readRoster(sql, g) as never, "G1")?.personId ?? null,
      ),
    ).toBeNull();
  });

  it("offers no one for the goal when the only spare never ranked Goalie", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, C, W, W, D, D, D, D, G, { W: 1 });
    await open(g);
    await publish(g);
    await reply(g, ids[7] as string, "out");
    expect(
      await inServer((sql) => fillFor(sql, readRoster(sql, g) as never, "G1")),
    ).toBeNull();
  });

  it("refuses Move In with a wrong check and changes nothing", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await reply(g, ids[1] as string, "out");
    await detect();
    const [alert] = await lateOuts();
    const real = (await moveIdOf(alert?.id as string)) as string;
    const forged = real.replace(/\.[0-9a-z]+$/, ".0000000000000000");
    expect(forged).not.toBe(real);
    expect(await pressId(forged)).not.toContain("Lineup updated");
    expect((await roster(g))?.publishes).toBe(1);
    expect(await pressId(real)).toContain("Lineup updated");
  });

  it("raises no late alert for a game whose season has not started", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7', source = 'league' WHERE id = ?",
        g,
      );
    });
    await reply(g, ids[1] as string, "out");
    await detect();
    expect(await lateOuts()).toEqual([]);
    await inServer((sql) =>
      sql.exec(
        "UPDATE league_seasons SET started_at = 1 WHERE season_ref = '7'",
      ),
    );
    await detect();
    expect(await lateOuts()).toHaveLength(1);
    await reply(g, ids[1] as string, "in");
    await inServer((sql) =>
      sql.exec(
        "UPDATE league_seasons SET started_at = NULL WHERE season_ref = '7'",
      ),
    );
    await detect();
    expect((await kinds("late-in")).length).toBe(0);
  });

  it("keeps every late alert row within a phone with a 20-character name, a long opponent and a 12:00 PM time", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET opponent = 'Wolverines of the Northern Valley' WHERE id = ?",
        g,
      );
      for (const id of ids)
        sql.exec(
          "UPDATE people SET name = 'ABCDEFGHIJ KLMNOPQRS', number = '11' WHERE id = ?",
          id,
        );
    });
    await open(g);
    await publish(g);
    const who = ids[1] as string;
    await reply(g, who, "out");
    await detect();
    const [out] = await lateOuts();
    const dropped = rowsOf(await rendered(out?.id as string));
    expect(
      dropped.some((row) => row.startsWith("<:") && row.includes("Late out")),
    ).toBe(true);
    for (const row of dropped) expect(shown(row), row).toBeLessThanOrEqual(40);
    await reply(g, who, "in");
    await detect();
    const [back] = await kinds("late-in");
    const returned = rowsOf(await rendered(back?.id as string));
    expect(returned.some((row) => row.includes("Late in"))).toBe(true);
    for (const row of returned) expect(shown(row), row).toBeLessThanOrEqual(40);
    // The filled state of a late out.
    await reply(g, who, "out");
    await detect();
    const [, again] = await lateOuts();
    await pressId((await moveIdOf(again?.id as string)) as string);
    const filled = rowsOf(await rendered(again?.id as string));
    expect(filled.some((row) => row.includes("Late out filled"))).toBe(true);
    for (const row of filled) expect(shown(row), row).toBeLessThanOrEqual(40);
  });

  it("a player who drops out and comes back is offered their place, and a second drop out is raised again", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const who = ids[1] as string;
    const was = (await slotOf(g, who)) as string;
    await reply(g, who, "out");
    await detect();
    await reply(g, who, "in");
    await detect();
    expect((await kinds("late-out"))[0]?.resolved_at).not.toBeNull();
    const [back] = await kinds("late-in");
    expect(back?.resolved_at).toBeNull();
    expect((await suggestion(back?.id as string))?.slot).toBe(was);
    const rows = rowsOf(await rendered(back?.id as string));
    expect(rows.some((row) => row.includes("Not placed"))).toBe(true);
    expect(rows.some((row) => /Moves to .*Line 1 wing/.test(row))).toBe(true);
    // The title and the "Lineup out" line are the spec's; the player rows stay short.
    for (const row of rows.slice(2)) expect(shown(row), row).toBeLessThan(40);
    const body = await rendered(back?.id as string);
    expect(body).toContain("Add as spare");
    expect(
      await pressId((await moveIdOf(back?.id as string)) as string),
    ).toContain("Lineup updated");
    expect(await slotOf(g, who)).toBe(was);
    expect((await roster(g))?.publishes).toBe(2);
    await detect();
    expect((await kinds("late-in"))[0]?.resolved_at).not.toBeNull();
    await reply(g, who, "out");
    await detect();
    const outs = await kinds("late-out");
    expect(outs).toHaveLength(2);
    expect(outs[1]?.resolved_at).toBeNull();
  });

  it("refuses players on Add as spare, Keep off and Scratch", async () => {
    await seed();
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { min_dressed: 4, max_dressed: 11 }),
    );
    const g = await game();
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    const [late] = await players(g, C);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", late),
    );
    await reply(g, late as string, "in");
    await detect();
    const [alert] = await kinds("late-in");
    const player = playerOf(ids[0] as string);
    for (const action of ["add-spare", "keep-off"])
      expect(
        await pressId(
          `tm:alert:${alertRef(alert?.id as string)}:${action}`,
          player,
        ),
      ).toContain("Captains and Alternates only");
    const rev = (await roster(g))?.revision;
    expect(await press(g, `scratch:${rev}`, player)).not.toContain("Scratch");
    expect((await roster(g))?.slots.some((s) => s.slot.startsWith("SC"))).toBe(
      false,
    );
    expect((await kinds("late-in"))[0]?.resolved_at).toBeNull();
  });

  it("a Move In before the season starts tells no player", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', '1', '7', 0, 1)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7' WHERE id = ?",
        g,
      );
    });
    await reply(g, ids[1] as string, "out");
    await detect();
    await inServer((sql) =>
      sql.exec("UPDATE league_seasons SET started_at = NULL"),
    );
    const [alert] = await lateOuts();
    expect(
      await pressId((await moveIdOf(alert?.id as string)) as string),
    ).toContain("Lineup updated");
    expect((await roster(g))?.publishes).toBe(2);
    expect(await notices()).toEqual([]);
  });
});

describe("Lineup changed timing", () => {
  it("one player moved twice in the window gets one notice, held from the last move, with the latest spot", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    const who = ids[0] as string;
    await _move(g, "L1C", "spare", (await roster(g))?.revision as number);
    await publish(g, "update");
    vi.setSystemTime(Date.now() + 60_000);
    const spare = (await slotOf(g, who)) as string;
    await _move(g, spare, "L1C", (await roster(g))?.revision as number);
    await publish(g, "update");
    const mine = (await notices()).filter((n) => n.id.endsWith(discordOf(who)));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.next_attempt).toBe((nowSeconds() + 300) * 1000);
    const message = await inServer((sql, core) => {
      expect(noticeReady(core, mine[0]?.id as string)).toBe("send");
      return sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id = ?",
          mine[0]?.id,
        )
        .one().message;
    });
    expect(message).toContain("on Line 1");
    expect(message).not.toContain("a spare");
  });

  it("never holds past a minute before the game", async () => {
    await seed();
    const g = await game(nowSeconds() + 180);
    const ids = await players(g, ...full);
    await open(g);
    await publish(g);
    await reply(g, ids[0] as string, "out");
    await publish(g, "update");
    const [row] = await notices();
    expect(row?.next_attempt).toBe((nowSeconds() + 120) * 1000);
  });

  it("waits for the end of quiet hours, and drops it if the game has started by then", async () => {
    await seed();
    // Quiet from now (four in the morning in Los Angeles) until six.
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<{ team: object }>("settings");
      state.storage.kv.put("settings", {
        ...stored,
        team: { quietStart: "04:00", quietEnd: "06:00" },
      });
    });
    const end = Date.parse("2030-01-01T14:00:00Z");
    const later = await game();
    const soon = await game(nowSeconds() + 3600);
    for (const g of [later, soon]) {
      const ids = await players(g, ...full);
      await open(g);
      await publish(g);
      await reply(g, ids[0] as string, "out");
      await publish(g, "update");
    }
    const rows = await notices();
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.next_attempt).toBe(end);
    const ready = await inServer((_, core) =>
      rows.map((row) => [row.id.split(":")[1], noticeReady(core, row.id, end)]),
    );
    expect(Object.fromEntries(ready)).toEqual({
      [later]: "send",
      [soon]: "drop",
    });
  });
});

describe("automatic publish, wakes and races", () => {
  const setMinutes = (minutes: number | null) =>
    inServer((sql) =>
      saveGameSettings(sql, "t1", { roster_publish_minutes: minutes }),
    );
  const auto = () => inServer((_, core) => autoPublish(core, nowSeconds()));

  it("an empty lineup waits, then goes out with the first In", async () => {
    await seed();
    await setMinutes(1500);
    const g = await game();
    expect(await auto()).toBe(0);
    await players(g, ...full);
    expect(await auto()).toBe(1);
    expect((await roster(g))?.state).toBe("published");
  });

  it("wakes only for publishes still to come, so an overdue one never loops the alarm", async () => {
    await seed();
    await setMinutes(60);
    const later = await game();
    const overdue = await game(nowSeconds() + 1800);
    const wakes = await inServer((_, core) => ({
      auto: autoPublishWakes(core, nowSeconds()),
      module: teamModule.wake?.(core) ?? [],
    }));
    const startsAt = await inServer(
      (sql) =>
        sql
          .exec<{ starts_at: number }>(
            "SELECT starts_at FROM games WHERE id = ?",
            later,
          )
          .one().starts_at,
    );
    expect(wakes.auto).toEqual([(startsAt - 3600) * 1000]);
    // The overdue publish is never offered as a wake, so the alarm cannot spin on it.
    const overdueAt =
      (await inServer(
        (sql) =>
          sql
            .exec<{ starts_at: number }>(
              "SELECT starts_at FROM games WHERE id = ?",
              overdue,
            )
            .one().starts_at,
      )) - 3600;
    expect(wakes.module).not.toContain(overdueAt * 1000);
    expect(wakes.module).toContain((startsAt - 3600) * 1000);
  });

  it("a Captain's Publish racing the automatic publish puts the lineup out once", async () => {
    await seed();
    const g = await game();
    await players(g, ...full);
    const seen = await open(g);
    await setMinutes(1500);
    expect(await auto()).toBe(1);
    const body = await send(click(`tm:game:${g}:publish:${seen}`));
    expect(body).not.toContain("The lines are sent");
    expect((await roster(g))?.publishes).toBe(1);
    expect(await notices()).toEqual([]);
  });
});

describe("over the maximum, subs and stale views", () => {
  it("suggests a sub first, in words, and refuses a stale Apply", async () => {
    await seed(small);
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { min_dressed: 4, max_skaters: 8 }),
    );
    const g = await game();
    const ids = await players(g, ...tenth);
    await inServer((sql) =>
      sql.exec(
        "UPDATE availability SET guest = 1 WHERE game_id = ? AND person_id = ?",
        g,
        ids[0],
      ),
    );
    const stale = await open(g);
    const tab = await send(click(`tm:game:${g}:lineup`));
    const guest = await inServer((sql) =>
      sql
        .exec<{ name: string; number: string }>(
          "SELECT name, number FROM people WHERE id = ?",
          ids[0],
        )
        .one(),
    );
    expect(tab).toContain(guest.name);
    expect(tab).toContain(`tm:game:${g}:sit:`);
    await reply(g, ids[2] as string, "out");
    expect(await press(g, `scratch:${stale}`)).toContain("The lines changed");
    expect((await roster(g))?.slots.some((s) => s.slot.startsWith("SC"))).toBe(
      false,
    );
  });
});

describe("drop out from a DM, and with teams off", () => {
  const dm = (g: string, action: string, discord: string) => {
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 3,
      data: { custom_id: `tm:dm:${guildId}:${g}:${action}` },
    });
    return { ...rest, user: { id: discord, username: "Player" } };
  };

  it("Drop out and Drop to Maybe in a DM leave the place open", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    outbound.mockImplementation(async () =>
      Response.json({ roles: [teamRole] }),
    );
    for (const [n, action, status] of [
      [1, "drop", "out"],
      [2, "drop-maybe", "maybe"],
    ] as const) {
      const who = ids[n] as string;
      const was = (await slotOf(g, who)) as string;
      await workshop().handleDm(dm(g, action, discordOf(who)) as never);
      expect(
        await inServer(
          (sql) =>
            sql
              .exec<{ status: string }>(
                "SELECT status FROM availability WHERE game_id = ? AND person_id = ?",
                g,
                who,
              )
              .one().status,
        ),
      ).toBe(status);
      expect(
        (await roster(g))?.slots.find((s) => s.slot === was)?.personId,
      ).toBeNull();
    }
  });

  it("Move In and Drop out do nothing while teams are off", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await reply(g, ids[1] as string, "out");
    await detect();
    const [alert] = await alerts();
    const move = (await moveIdOf(alert?.id as string)) as string;
    await runInDurableObject(workshop(), (_, state) => {
      turnTeamsOff(state.storage);
    });
    const before = await roster(g);
    await pressId(move);
    await send(click(`tm:game:${g}:drop:out`, playerOf(ids[2] as string)));
    const after = await roster(g);
    expect(after?.revision).toBe(before?.revision);
    expect(after?.publishes).toBe(before?.publishes);
  });
});

describe("with the Game day API", () => {
  const dayCaptain = {
    id: userId,
    name: "Skater",
    roles: [teamRole, captainRole],
    permissions: "0",
  };
  const revisionOf = (gameId: string) =>
    inServer(
      (sql) =>
        sql
          .exec<{ r: number }>(
            "SELECT gameday_revision r FROM games WHERE id = ?",
            gameId,
          )
          .one().r,
    );
  const setMinutes = (minutes: number | null) =>
    inServer((sql) =>
      saveGameSettings(sql, "t1", { roster_publish_minutes: minutes }),
    );
  /** Runs one write and checks that a poll with the revision from before sees it. */
  const seen = async (gameId: string, write: () => Promise<unknown>) => {
    const before = await revisionOf(gameId);
    await write();
    const poll = await workshop().gamedayGame(dayCaptain, gameId, before);
    expect(await revisionOf(gameId)).toBeGreaterThan(before);
    expect(poll.game).not.toMatchObject({ unchanged: true });
  };

  it("moves the poll revision for an automatic publish, a drop out, a fill and a late In placement", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await setMinutes(1500);
    await seen(g, () => inServer((_, core) => autoPublish(core, nowSeconds())));
    expect((await roster(g))?.state).toBe("published");
    await seen(g, () => reply(g, ids[1] as string, "out"));
    await detect();
    const [alert] = await alerts();
    const move = (await moveIdOf(alert?.id as string)) as string;
    await seen(g, () => pressId(move, captain, "300000000000000010"));
    const [late] = await players(g, C);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", late),
    );
    await reply(g, late as string, "in");
    await detect();
    const lateIn = (await alerts()).find((a) => a.kind === "late-in");
    await seen(g, () =>
      send(
        click(`tm:alert:${alertRef(lateIn?.id as string)}:add-spare`, captain, {
          id: "300000000000000011",
        }),
      ),
    );
  });

  it("names who ended a late change only when another person did", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await reply(g, ids[1] as string, "out");
    await detect();
    const [out] = await alerts();
    const move = (await moveIdOf(out?.id as string)) as string;
    await pressId(move, captain, "300000000000000020");
    const [late] = await players(g, C);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", late),
    );
    await reply(g, late as string, "in");
    await detect();
    const id = (await alerts()).find((a) => a.kind === "late-in")?.id as string;
    const press = async (press: string) =>
      text(
        await send(
          click(`tm:alert:${alertRef(id)}:add-spare`, captain, { id: press }),
        ),
      );
    // Somebody claimed it, and then the cause went away by itself.
    await inServer((_, core) =>
      claimAlert(core, id, ids[2] as string, nowSeconds()),
    );
    await reply(g, late as string, "out");
    await detect();
    const system = await press("300000000000000021");
    expect(system).toContain("That is already settled");
    expect(system).not.toContain("put this away");
    // Another person ended it.
    await inServer((sql) =>
      sql.exec(
        "UPDATE ca_alerts SET detail = json_set(detail, '$.ended', 'person') WHERE id = ?",
        id,
      ),
    );
    expect(await press("300000000000000022")).toContain("put this away");
  });

  it("does not tell a Captain that somebody was faster than their own press", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await reply(g, ids[1] as string, "out");
    await detect();
    const [out] = await alerts();
    const move = (await moveIdOf(out?.id as string)) as string;
    await pressId(move, captain, "300000000000000030");
    const again = text(await pressId(move, captain, "300000000000000031"));
    expect(again).toContain("That is already settled");
    expect(again).not.toContain("faster");
    expect(again).not.toContain("put this away");
  });

  it("raises, publishes and fills nothing for a cancelled game, and the Game day API calls it closed", async () => {
    await seed(small);
    const g = await game();
    const ids = await players(g, ...tenth);
    await open(g);
    await publish(g);
    await setMinutes(1500);
    const second = await game();
    await players(second, ...tenth);
    await open(second);
    await inServer((sql) =>
      sql.exec(
        "UPDATE games SET status = 'cancelled' WHERE id IN (?, ?)",
        g,
        second,
      ),
    );
    const published = (await roster(g))?.publishes;
    await inServer((sql) => {
      sql.exec(
        "UPDATE availability SET status = 'out' WHERE game_id = ? AND person_id = ?",
        g,
        ids[1],
      );
    });
    await detect();
    expect(await alerts()).toEqual([]);
    expect(await inServer((_, core) => autoPublish(core, nowSeconds()))).toBe(
      0,
    );
    expect((await roster(second))?.state).not.toBe("published");
    expect((await roster(g))?.publishes).toBe(published);
    expect(
      await inServer((_, core) => autoPublishWakes(core, nowSeconds())),
    ).toEqual([]);
    expect(
      await workshop().submitGameday(dayCaptain, {
        opId: crypto.randomUUID(),
        action: "attendance-mark",
        gameId: g,
        personId: ids[0],
        status: "here",
        expectedVersion: null,
      }),
    ).toMatchObject({ code: "game-closed" });
  });

  it("keeps one alarm at the earliest wake of every source and never a time in the past", async () => {
    await seed();
    await setMinutes(60);
    const g = await game(nowSeconds() + 7200);
    await game(nowSeconds() + 1800);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES ('old', '{}', ?)",
        Date.now(),
      ),
    );
    const now = Date.now();
    const wakes = await inServer((_, core) => teamModule.wake?.(core) ?? []);
    const startsAt = await inServer(
      (sql) =>
        sql
          .exec<{ starts_at: number }>(
            "SELECT starts_at FROM games WHERE id = ?",
            g,
          )
          .one().starts_at,
    );
    expect(wakes).toContain((startsAt - 3600) * 1000);
    expect(wakes.filter((time) => time < now)).toEqual([]);
    expect(wakes.length).toBeGreaterThan(1);
    // Time reaches the publish: it goes out, and no source offers a time already past.
    vi.setSystemTime((startsAt - 3600) * 1000);
    await inServer((_, core) => autoPublish(core, nowSeconds()));
    const later = await inServer((_, core) => teamModule.wake?.(core) ?? []);
    expect(later.filter((time) => time < Date.now())).toEqual([]);
  });

  it("runs the alarm through a simulated day with both wake sources active, without looping", async () => {
    // Every player's ticket carries a picture; drawing them all says nothing about the wakes.
    fakeDrawing();
    await seed();
    await setMinutes(60);
    const soon = await game(nowSeconds() + 2 * 3600);
    await players(soon, ...full);
    await open(soon);
    await game(nowSeconds() + 5 * 3600);
    await game(nowSeconds() + 30 * 3600);
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO gameday_ops (id, result, created_at) VALUES ('old', '{}', ?)",
        Date.now(),
      ),
    );
    // The repo's Discord fake: every call succeeds with a message or channel.
    let next = 0;
    outbound.mockReset().mockImplementation(async () =>
      Response.json({
        id: `20000000000000${String(++next).padStart(4, "0")}`,
      }),
    );
    const alarmAt = () =>
      runInDurableObject(workshop(), (_, state) => state.storage.getAlarm());
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.setAlarm(Date.now()),
    );
    const end = Date.now() + DAY * 1000;
    let runs = 0;
    let pastInARow = 0;
    let worstPastInARow = 0;
    let last = Date.now();
    while (runs < 5000) {
      await runDurableObjectAlarm(workshop());
      runs++;
      const at = await alarmAt();
      if (at === null) break;
      pastInARow = at <= Date.now() ? pastInARow + 1 : 0;
      worstPastInARow = Math.max(worstPastInARow, pastInARow);
      if (at > end) break;
      last = Date.now();
      vi.setSystemTime(Math.max(at, Date.now()));
    }
    expect(last).toBeLessThanOrEqual(end);
    expect(worstPastInARow).toBeLessThanOrEqual(1);
    // The module tick runs at most once a minute, so a day is at most 1440 runs.
    expect(runs).toBeLessThan(1440);
    const published = await inServer(
      (sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM rosters WHERE state = 'published'",
          )
          .one().n,
    );
    expect(published).toBeGreaterThanOrEqual(1);
  });

  it("publishes nothing while Teams is off, and once with no alarm loop when on again", async () => {
    await seed();
    await setMinutes(60);
    const soon = await game(nowSeconds() + 2 * 3600);
    await players(soon, ...full);
    await open(soon);
    let next = 0;
    outbound.mockReset().mockImplementation(async () =>
      Response.json({
        id: `20000000000000${String(++next).padStart(4, "0")}`,
      }),
    );
    const setTeams = (on: boolean) =>
      runInDurableObject(workshop(), (_, state) =>
        state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } }),
      );
    const alarmAt = () =>
      runInDurableObject(workshop(), (_, state) => state.storage.getAlarm());
    const runAlarm = async () => {
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.setAlarm(Date.now()),
      );
      await runDurableObjectAlarm(workshop());
    };
    const published = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ n: number }>(
              "SELECT COUNT(*) AS n FROM rosters WHERE state = 'published'",
            )
            .one().n,
      );
    await setTeams(false);
    // Past the publish time, with Teams off.
    vi.setSystemTime(Date.now() + 90 * 60 * 1000);
    await runAlarm();
    expect(await published()).toBe(0);
    expect(outbound).not.toHaveBeenCalled();
    const idle = await alarmAt();
    expect(idle === null || idle > Date.now()).toBe(true);
    await setTeams(true);
    await runAlarm();
    let runs = 0;
    for (
      let at = await alarmAt();
      at !== null && at <= Date.now() && runs < 5;
      at = await alarmAt()
    ) {
      await runDurableObjectAlarm(workshop());
      runs++;
    }
    expect(runs).toBeLessThanOrEqual(1);
    expect(await published()).toBe(1);
    expect((await roster(soon))?.publishes).toBe(1);
  });

  it("clamps an overdue module wake to the last run plus a minute", async () => {
    const overdue: Module = {
      ...teamModule,
      id: "team",
      wake: () => [Date.now() - 5000],
    };
    const result = await runInDurableObject(workshop(), (_, state) => {
      const ran = Date.now() - 10_000;
      state.storage.kv.put("module-ran:team:tick", ran);
      return { ran, wake: moduleWake(state.storage, overdue) };
    });
    expect(result.wake).toEqual([result.ran + 60_000]);
  });
});

describe("gates that ask first", () => {
  const manager: Who = {
    access: { manager: true },
    actorId: "100000000000000300",
    rank: () => null,
  };
  const suspend = (personId: string) =>
    inServer((sql) =>
      applyDisciplineAction(
        {
          sql,
          who: manager,
          personId: undefined,
          now: nowSeconds(),
          zone: "America/Los_Angeles",
        },
        { action: "susp-add", teamId: "t1", personId, games: 1 },
      ),
    );
  /** The game the day after the test clock's today, so a suspension entered today covers it. */
  const later = (g: string) =>
    inServer((sql) =>
      sql.exec("UPDATE games SET local_date = '2030-01-02' WHERE id = ?", g),
    );
  const lock = (g: string, personId: string) =>
    inServer((sql) =>
      sql.exec(
        "UPDATE roster_slots SET locked = 1 WHERE game_id = ? AND person_id = ?",
        g,
        personId,
      ),
    );
  /** A drafted lineup whose first player is locked in and then suspended. */
  async function held() {
    await seed(small);
    const g = await game();
    await later(g);
    const ids = await players(g, ...tenth);
    await open(g);
    await lock(g, ids[0] as string);
    await suspend(ids[0] as string);
    return { g, ids };
  }
  const anywayOf = (body: string) =>
    /tm:game:g\d+:publish-anyway:(\d+\.[0-9a-f]{8})/.exec(body)?.[0];

  it("answers a refused publish with the issue in words and a Publish anyway button, and no chirp", async () => {
    const { g } = await held();
    const body = await publish(g);
    expect(body).toContain("Send the lines anyway?");
    expect(body).toContain("is suspended");
    expect(anywayOf(body)).toBeDefined();
    expect((await roster(g))?.state).toBe("draft");
  });

  it("publishes on Publish anyway once for a click delivered twice, also after a restart", async () => {
    const { g } = await held();
    const id = anywayOf(await publish(g)) as string;
    expectLogs("eligibility_publish");
    const again = "300000000000000010";
    expect(await pressId(id, captain, again)).toContain("The lines are sent");
    await evictDurableObject(workshop());
    await pressId(id, captain, again);
    expect((await roster(g))?.state).toBe("published");
    expect((await roster(g))?.publishes).toBe(1);
  });

  it("refuses again with the new list when the issues changed between the refusal and the click", async () => {
    const { g, ids } = await held();
    const id = anywayOf(await publish(g)) as string;
    await lock(g, ids[1] as string);
    await suspend(ids[1] as string);
    // The old hash on the lineup as it stands now.
    const oldHash = id.split(".")[1];
    const body = await pressId(
      `tm:game:${g}:publish-anyway:${(await roster(g))?.revision}.${oldHash}`,
    );
    expect(body).toContain("2 things open. Send the lines anyway?");
    expect(body.match(/is suspended/g)).toHaveLength(2);
    expect((await roster(g))?.state).toBe("draft");
    const fresh = anywayOf(await publish(g)) as string;
    expect(fresh).not.toBe(id);
    expectLogs("eligibility_publish");
    expect(await pressId(fresh)).toContain("The lines are sent");
  });

  it("asks before answering In for a suspended player and stores it on In anyway", async () => {
    await seed(small);
    const g = await game();
    await later(g);
    const [p] = await players(g, W);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", p),
    );
    await suspend(p as string);
    const asked = await send(click(`tm:game:${g}:in:${p}`));
    expect(asked).toContain("Answer in anyway?");
    expect(asked).toContain(`tm:game:${g}:in-anyway:${p}`);
    // The captain may leave the player out, or look at why in Rally.
    expect(asked).toContain(`tm:game:${g}:back`);
    expect(asked).toContain(`/apps/gameday/${g}`);
    expect(asked).toContain("forfeit");
    expect(await inServer((sql) => answerOf(sql, g, p as string))).toBeNull();
    await send(click(`tm:game:${g}:in-anyway:${p}`));
    expect(
      await inServer((sql) => answerOf(sql, g, p as string)),
    ).toMatchObject({ status: "in" });
  });

  it("refuses Publish anyway to a plain player and to another team's Captain, and publishes nothing", async () => {
    const { g, ids } = await held();
    const id = anywayOf(await publish(g)) as string;
    const rival = member("100000000000000099", "Rival", true);
    rival.roles = ["100000000000000999", captainRole];
    for (const who of [playerOf(ids[1] as string), rival]) {
      const body = await pressId(id, who);
      expect(body).not.toContain("The lines are sent");
      expect(body).not.toContain("Issues changed");
    }
    expect((await roster(g))?.state).toBe("draft");
    expect((await roster(g))?.publishes).toBe(0);
  });

  it("stores an In anyway once for a click delivered twice, and asks again when the hash it showed is gone", async () => {
    await seed(small);
    const g = await game();
    await later(g);
    const [p] = await players(g, W);
    await inServer((sql) =>
      sql.exec("DELETE FROM availability WHERE person_id = ?", p),
    );
    await suspend(p as string);
    await send(click(`tm:game:${g}:in:${p}`));
    const logged = () =>
      inServer(
        (sql) =>
          sql
            .exec<{ n: number }>(
              "SELECT COUNT(*) n FROM availability_log WHERE game_id = ? AND person_id = ? AND status = 'in'",
              g,
              p,
            )
            .one().n,
      );
    // A hash that no longer matches what stands now: asked again, nothing stored.
    await inServer((_, core) =>
      core.storage.kv.put(`tm-anyway:${g}:${userId}:${p}`, "00000000"),
    );
    const changed = await send(click(`tm:game:${g}:in-anyway:${p}`));
    expect(changed).toContain("The reason changed. In anyway?");
    expect(await logged()).toBe(0);
    // Asked again with the hash as it stands, then delivered twice across a restart.
    await send(click(`tm:game:${g}:in:${p}`));
    const again = "300000000000000020";
    await send(click(`tm:game:${g}:in-anyway:${p}`, captain, { id: again }));
    await evictDurableObject(workshop());
    await send(click(`tm:game:${g}:in-anyway:${p}`, captain, { id: again }));
    expect(await logged()).toBe(1);
  });
});
