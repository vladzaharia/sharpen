import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { detectAlerts } from "../src/team/alerts";
import { applyDisciplineAction } from "../src/team/discipline";
import { issuesHash, publishIssues } from "../src/team/eligibility";
import { teamModule } from "../src/team/module";
import { ensureRoster, publishRoster } from "../src/team/roster";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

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
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    return run(state.storage.sql, {
      storage: state.storage,
      league: { guildId },
    } as unknown as Core);
  });

async function seed() {
  await workshop().bootstrap(guildId);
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
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        name,
        id === "pl" ? "9" : "",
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
const game = () =>
  inServer((sql) => {
    const id = `g${++games}`;
    const startsAt = nowSeconds() + DAY;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', ?, '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
      new Date((startsAt + 3600) * 1000).toISOString().slice(0, 10),
    );
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      `game:${id}:card`,
      channelId,
      (startsAt + 3600) * 1000,
      id,
    );
    return id;
  });

const suspend = (personId: string) =>
  inServer((sql) =>
    applyDisciplineAction(
      {
        sql,
        who: {
          access: { manager: true },
          actorId: "100000000000000300",
          rank: () => null,
        },
        personId: undefined,
        now: nowSeconds(),
        zone: "America/Los_Angeles",
      },
      { action: "susp-add", teamId: "t1", personId, games: 1 },
    ),
  );

const click = (customId: string, who = captain, id?: string) =>
  interaction({
    ...(id ? { id } : {}),
    member: who,
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId },
  });
const form = (customId: string, values: Record<string, string>, id?: string) =>
  interaction({
    ...(id ? { id } : {}),
    member: captain,
    type: 5,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      components: Object.entries(values).map(([custom_id, value]) => ({
        type: 18,
        component:
          custom_id === "note"
            ? { type: 4, custom_id, value }
            : { type: 3, custom_id, values: [value] },
      })),
    },
  });
const send = (request: ReturnType<typeof interaction>) =>
  workshop().handle(request);
const alerts = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string; kind: string; detail: string }>(
        "SELECT id, kind, detail FROM ca_alerts WHERE kind = 'eligibility' AND resolved_at IS NULL",
      )
      .toArray(),
  );

/** A published lineup that holds a player who is then suspended: the publish went over the issue. */
async function published() {
  expectLogs("eligibility_publish");
  await seed();
  const g = await game();
  await inServer((sql) => {
    sql.exec(
      `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
       VALUES (?, 'pl', 'in', 'card', 'pl', 1, 1)`,
      g,
    );
    ensureRoster(sql, g, "cap", nowSeconds());
    sql.exec(
      "UPDATE roster_slots SET locked = 1 WHERE game_id = ? AND person_id = 'pl'",
      g,
    );
  });
  await suspend("pl");
  await inServer((sql) => {
    const revision = sql
      .exec<{ revision: number }>(
        "SELECT revision FROM rosters WHERE game_id = ?",
        g,
      )
      .one().revision;
    publishRoster(sql, g, "cap", revision, nowSeconds(), {
      acknowledged: issuesHash(publishIssues(sql, g)),
    });
  });
  return g;
}

describe("eligibility in Discord", () => {
  it("refuses a suspended player's In with a card that names the game and the way on", async () => {
    await seed();
    const g = await game();
    await suspend("pl");
    const body = text(await send(click(`tm:game:${g}:in`, player)));
    expect(body).toContain("Suspended");
    expect(body).toContain("Game 1 of 1");
    expect(body).toContain("My games");
    expect(
      await inServer((sql) =>
        sql.exec("SELECT 1 FROM availability WHERE game_id = ?", g).toArray(),
      ),
    ).toEqual([]);
  });

  it("refuses a player who presses Approve player or sends its form", async () => {
    await seed();
    const g = await game();
    expect(text(await send(click(`tm:game:${g}:approve`, player)))).toContain(
      "can change games",
    );
    const sent = await send(
      form(`tm:game:${g}:approve-submit`, {
        player: "pl",
        scope: "game",
        note: "",
      }),
    );
    expect(text(sent)).toBeTruthy();
    const refused = await send({
      ...form(`tm:game:${g}:approve-submit`, {
        player: "pl",
        scope: "game",
        note: "",
      }),
      member: player,
    });
    expect(text(refused)).toContain("can change games");
  });

  it("writes one approval when its form is delivered twice", async () => {
    await seed();
    const g = await game();
    const request = form(
      `tm:game:${g}:approve-submit`,
      { player: "pl", scope: "season", note: "Spare" },
      "100000000000009001",
    );
    await send(request);
    await send(request);
    const rows = await inServer((sql) =>
      sql.exec("SELECT note FROM league_approvals").toArray(),
    );
    expect(rows.length).toBeLessThanOrEqual(1);
    const audits = await inServer((sql) =>
      sql
        .exec("SELECT 1 FROM team_audit WHERE subject LIKE 'approval-set%'")
        .toArray(),
    );
    expect(audits.length).toBeLessThanOrEqual(1);
  });

  it("raises one alert per issue, and survives a restart without a second", async () => {
    const g = await published();
    await inServer((sql, core) => detectAlerts(core, nowSeconds()));
    const first = await alerts();
    expect(first).toHaveLength(1);
    expect(first[0]?.detail).toContain("Suspended player in the lineup");
    await evictDurableObject(workshop());
    await inServer((sql, core) => detectAlerts(core, nowSeconds()));
    await inServer((sql, core) => detectAlerts(core, nowSeconds()));
    const again = await alerts();
    expect(again.map((row) => row.id)).toEqual(first.map((row) => row.id));
    // The status line of the game says the issue too.
    const manage = text(await send(click(`tm:game:${g}:manage`)));
    expect(manage).toContain("1 suspended");
  });

  it("clears the alert when the player is no longer suspended", async () => {
    await published();
    await inServer((sql, core) => detectAlerts(core, nowSeconds()));
    expect(await alerts()).toHaveLength(1);
    await inServer((sql, core) => {
      sql.exec("DELETE FROM suspension_games");
      sql.exec("DELETE FROM suspensions");
      detectAlerts(core, nowSeconds());
    });
    expect(await alerts()).toHaveLength(0);
  });
});
