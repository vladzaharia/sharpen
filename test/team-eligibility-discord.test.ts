import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core, Post } from "../src/core/module";
import {
  ALERT_POSTS,
  alertRef,
  claimAlert,
  detectAlerts,
  playedWhileSuspended,
  raiseAlert,
  resolveAlert,
} from "../src/team/alerts";
import {
  applyDisciplineAction,
  type SuspensionChange,
} from "../src/team/discipline";
import { issuesHash, publishIssues } from "../src/team/eligibility";
import { openEligibility } from "../src/team/eligibility-open";
import { teamModule } from "../src/team/module";
import { ensureRoster, publishRoster } from "../src/team/roster";
import { seedRules } from "../src/team/rules/store";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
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
/** What the Game Day banners read for a game: the same function the Discord alerts read. */
const banners = (gameId: string) =>
  inServer((sql) =>
    openEligibility(
      sql,
      sql
        .exec<{
          id: string;
          team_id: string;
          status: string;
          starts_at: number;
        }>(
          "SELECT id, team_id, status, starts_at FROM games WHERE id = ?",
          gameId,
        )
        .one(),
      nowSeconds(),
    ),
  );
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
      ["cap", "Alex Skater", userId],
      ["pl", "Pat Lee", playerId],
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
    expect(body).toContain("You are suspended for");
    expect(body).toContain("Game 1 of 1");
    expect(body).toContain("tm:me:-:my-games");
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
      { player: "pl", scope: "game", note: "Spare" },
      "100000000000009001",
    );
    await send(request);
    await send(request);
    const rows = await inServer((sql) =>
      sql.exec("SELECT note FROM league_approvals").toArray(),
    );
    expect(rows).toHaveLength(1);
    const audits = await inServer((sql) =>
      sql
        .exec("SELECT 1 FROM team_audit WHERE subject LIKE 'approval-set%'")
        .toArray(),
    );
    expect(audits).toHaveLength(1);
  });

  it("raises one alert per issue, and survives a restart without a second", async () => {
    const g = await published();
    await inServer((_, core) => detectAlerts(core, nowSeconds()));
    const first = await alerts();
    expect(first).toHaveLength(1);
    expect(first[0]?.detail).toContain("Suspended player in the lineup");
    expect((await banners(g)).lineup.map((issue) => issue.kind)).toEqual([
      "suspended",
    ]);
    await evictDurableObject(workshop());
    await inServer((_, core) => detectAlerts(core, nowSeconds()));
    await inServer((_, core) => detectAlerts(core, nowSeconds()));
    const again = await alerts();
    expect(again.map((row) => row.id)).toEqual(first.map((row) => row.id));
    // The status line of the game says the issue too.
    const manage = text(await send(click(`tm:game:${g}:manage`)));
    expect(manage).toContain("**Suspended:** Pat Lee");
    const card = await inServer((_, core) =>
      text(
        ALERT_POSTS["ca-status"].render(core, { id: `ca:${g}:status` } as Post),
      ),
    );
    expect(card).toContain("1 suspended");
  });

  it("shows no banner and raises no alert beyond the 72 hour window", async () => {
    const g = await published();
    await inServer((sql, core) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        nowSeconds() + 4 * DAY,
        nowSeconds() + 4 * DAY + 3600,
        g,
      );
      detectAlerts(core, nowSeconds());
    });
    expect(await alerts()).toHaveLength(0);
    expect((await banners(g)).lineup).toHaveLength(0);
  });

  it("clears the alert when the player is no longer suspended", async () => {
    const g = await published();
    await inServer((_, core) => detectAlerts(core, nowSeconds()));
    expect(await alerts()).toHaveLength(1);
    expect((await banners(g)).lineup).toHaveLength(1);
    await inServer((sql, core) => {
      sql.exec("DELETE FROM suspension_games");
      sql.exec("DELETE FROM suspensions");
      detectAlerts(core, nowSeconds());
    });
    expect(await alerts()).toHaveLength(0);
    expect((await banners(g)).lineup).toHaveLength(0);
  });

  it("reopens the one alert when the issue comes back", async () => {
    await published();
    const run = () => inServer((_, core) => detectAlerts(core, nowSeconds()));
    const total = () =>
      inServer((sql) =>
        sql
          .exec(
            "SELECT COUNT(*) AS n FROM ca_alerts WHERE kind = 'eligibility'",
          )
          .one(),
      );
    await run();
    const [first] = await alerts();
    for (let round = 0; round < 2; round++) {
      await inServer((sql) => {
        sql.exec("DELETE FROM suspension_games");
        sql.exec("DELETE FROM suspensions");
      });
      await run();
      expect(await alerts()).toHaveLength(0);
      await suspend("pl");
      await run();
      expect((await alerts()).map((row) => row.id)).toEqual([first?.id]);
    }
    expect(await total()).toEqual({ n: 1 });
  });

  it("gives the eligibility alert Game day and Rule, and refuses a player who presses them", async () => {
    await published();
    await inServer((_, core) => detectAlerts(core, nowSeconds()));
    const [alert] = await alerts();
    const id = alert?.id ?? "";
    const body = await inServer((_, core) =>
      text(ALERT_POSTS["ca-alert"].render(core, { id: `ca:${id}` } as Post)),
    );
    for (const want of ["Manage game", "Rally", "Rule", ":rules"])
      expect(body).toContain(want);
    expect(body).not.toContain("Find sub");
    expect(body).not.toContain("/dashboard");
    const ref = alertRef(id);
    for (const action of ["rules", "find-sub", "nudge", "manage"])
      expect(
        text(await send(click(`tm:alert:${ref}:${action}`, player))),
      ).toContain("Captains and Alternates only");
  });

  it("raises Played while suspended once, however often the recount says it", async () => {
    const g = await published();
    const change = (await inServer((sql) => {
      const suspension = sql
        .exec("SELECT * FROM suspensions WHERE person_id = 'pl'")
        .one();
      return {
        kind: "served",
        suspension,
        before: null,
        actorId: "x",
        gameId: g,
        served: { before: "served", after: "not-served" },
      };
    })) as unknown as SuspensionChange;
    for (let n = 0; n < 2; n++)
      await inServer((sql) => playedWhileSuspended(sql, change));
    const found = (await alerts()).filter((row) =>
      row.detail.includes("played:pl"),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.detail).toContain("Played while suspended");
  });

  it("raises Below the league minimum at 5 In, and clears it at 7", async () => {
    await seed();
    const g = await game();
    await inServer((sql, core) => {
      seedRules(core.storage);
      chooseBook(sql, "t1");
      for (let n = 0; n < 7; n++)
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, '')",
          `x${n}`,
          `Extra ${n}`,
        );
      for (let n = 0; n < 5; n++)
        sql.exec(
          `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
           VALUES (?, ?, 'in', 'card', ?, 1, 1)`,
          g,
          `x${n}`,
          `x${n}`,
        );
      detectAlerts(core, nowSeconds());
    });
    const open = () =>
      inServer((sql) =>
        sql
          .exec<{ kind: string }>(
            "SELECT kind FROM ca_alerts WHERE resolved_at IS NULL ORDER BY kind",
          )
          .toArray()
          .map((row) => row.kind),
      );
    expect(await open()).toEqual(["below-start"]);
    expect((await banners(g)).belowStart).toMatchObject({
      count: 5,
      minimum: 6,
      source: expect.stringMatching(/\S/),
    });
    const shown = await inServer((sql, core) => {
      const id = sql
        .exec<{ id: string }>(
          "SELECT id FROM ca_alerts WHERE kind = 'below-start'",
        )
        .one().id;
      return text(
        ALERT_POSTS["ca-alert"].render(core, { id: `ca:${id}` } as Post),
      );
    });
    for (const want of ["Find sub", "Nudge", "Manage game"])
      expect(shown).toContain(want);
    await inServer((sql, core) => {
      for (const n of [5, 6])
        sql.exec(
          `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
           VALUES (?, ?, 'in', 'card', ?, 1, 1)`,
          g,
          `x${n}`,
          `x${n}`,
        );
      detectAlerts(core, nowSeconds());
    });
    expect(await open()).not.toContain("below-start");
    expect((await banners(g)).belowStart).toBeNull();
  });

  it("raises no below-start alert before the game's Who's in post is out", async () => {
    await seed();
    const g = await game();
    await inServer((sql, core) => {
      seedRules(core.storage);
      chooseBook(sql, "t1");
      sql.exec("DELETE FROM posts WHERE id = ?", `game:${g}:card`);
      detectAlerts(core, nowSeconds());
    });
    const kinds = await inServer((sql) =>
      sql
        .exec<{ kind: string }>("SELECT kind FROM ca_alerts")
        .toArray()
        .map((row) => row.kind),
    );
    expect(kinds).not.toContain("below-start");
    expect((await banners(g)).belowStart).toBeNull();
  });

  it("does not reopen an alert a person ended, but reopens one the state ended", async () => {
    await seed();
    const g = await game();
    const input = {
      kind: "sheet-differs" as const,
      teamId: "t1",
      gameId: g,
      key: "pl:sheet-absent",
      mention: false,
      title: "Game sheet differs",
      lines: ["Marked here"],
      now: nowSeconds(),
    };
    const raise = () => inServer((_, core) => raiseAlert(core, input));
    const open = () =>
      inServer((sql) =>
        sql
          .exec("SELECT id FROM ca_alerts WHERE resolved_at IS NULL")
          .toArray(),
      );
    const { id } = await raise();
    await inServer((_, core) =>
      resolveAlert(core, id, nowSeconds(), undefined, "person"),
    );
    expect(await open(), "after press").toEqual([]);
    await raise();
    expect(await open(), "after raise").toEqual([]);
    // The state ending an alert is not a decision: the same cause comes back.
    const other = await inServer((_, core) =>
      raiseAlert(core, { ...input, key: "pl:sheet-played" }),
    );
    await inServer((_, core) => resolveAlert(core, other.id, nowSeconds()));
    await raise();
    await inServer((_, core) =>
      raiseAlert(core, { ...input, key: "pl:sheet-played" }),
    );
    expect(await open()).toEqual([{ id: other.id }]);
  });

  it("does not call someone faster after a press that did nothing", async () => {
    await seed();
    const g = await game();
    const { id } = await inServer((_, core) =>
      raiseAlert(core, {
        kind: "sheet-differs",
        teamId: "t1",
        gameId: g,
        key: "pl:sheet-absent",
        mention: false,
        title: "Game sheet differs",
        lines: ["Marked here"],
        now: nowSeconds(),
      }),
    );
    await inServer((_, core) => claimAlert(core, id, "pl", nowSeconds()));
    const press = () => send(click(`tm:alert:${alertRef(id)}:keep-mine`));
    expect(text(await press())).toContain("That is already settled");
    expect(text(await press())).toContain("That is already settled");
  });

  it("edits a late alert posted in the last 15 minutes in place, and posts a fresh one later", async () => {
    await seed();
    const g = await game();
    const now = nowSeconds();
    const input = {
      kind: "late-in" as const,
      teamId: "t1",
      gameId: g,
      key: "pl:1",
      mention: true,
      title: "Late in",
      lines: ["Pat Lee"],
      now,
    };
    const { id } = await inServer((_, core) => raiseAlert(core, input));
    const post = (at: number) =>
      inServer((sql) => {
        sql.exec("DELETE FROM posts WHERE id LIKE ?", `%${id}%`);
        sql.exec(
          "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'ca-alert', ?, 'm9', ?, ?, 0, 'team', ?, 1)",
          `ca:${id}`,
          channelId,
          (now + DAY) * 1000,
          at,
          g,
        );
      });
    const rows = () =>
      inServer((sql) =>
        sql
          .exec<{ id: string }>(
            "SELECT id FROM posts WHERE id LIKE ?",
            `%${id}%`,
          )
          .toArray()
          .map((row) => row.id),
      );
    const toggle = async (at: number) => {
      await post(at);
      await inServer((_, core) => resolveAlert(core, id, now));
      await inServer((_, core) => raiseAlert(core, input));
    };
    await toggle(now - 60);
    expect(await rows()).toEqual([`ca:${id}`]);
    await toggle(now - 3600);
    expect(await rows()).toEqual([`caold:${id}:${now}`]);
  });

  it("offers Rest of season only for a game with a season", async () => {
    await seed();
    const g = await game();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2143', '11260', 'test', 0)",
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '9941', '2143', '11260', '900009', 0, 0)",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('pl', 'khl', '9941', '900001', 'test', 0)",
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'pl', 'in', 'card', 'pl', 1, 1)",
        g,
      );
      ensureRoster(sql, g, "cap", nowSeconds());
    });
    const modal = async () => text(await send(click(`tm:game:${g}:approve`)));
    await inServer((sql) =>
      sql.exec("UPDATE games SET season_ref = '2143' WHERE id = ?", g),
    );
    expect(await modal()).toContain("The rest of the season");
    await inServer((sql) =>
      sql.exec("UPDATE games SET season_ref = NULL WHERE id = ?", g),
    );
    const bare = await modal();
    expect(bare).not.toContain("The rest of the season");
  });
});
