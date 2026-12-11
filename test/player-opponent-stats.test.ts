import { runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import type { PlayerCtx } from "../src/player/games";
import { playerRead } from "../src/player/home";
import type { PlayerGame } from "../src/player/views";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

const ZONE = "America/Los_Angeles";
const ROLE = "100000000000000031";
const NOW = Math.floor(
  Temporal.PlainDateTime.from("2026-12-15T09:00").toZonedDateTime(ZONE)
    .epochMilliseconds / 1000,
);

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const inServer = <T>(run: (sql: SqlStorage, core: Core) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

type Line = [ref: string, name: string, games: number, g: number, a: number];
const seed = (
  options: {
    link?: boolean;
    opponentRef?: string | null;
    rows?: Line[];
    ours?: string[];
  } = {},
) =>
  inServer((sql, core) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      ROLE,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('me', 'Skater')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'me', ?)",
      userId,
      JSON.stringify([ROLE]),
    );
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", { timeZone: ZONE });
    const linked = options.link ?? true;
    sql.exec(
      `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, opponent_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, ?, ?, ?, ?, ?, ?, '2026-12-19', '19:00', 'Wolves', ?, 'scheduled', 0, 0)`,
      ...(linked
        ? ["khl", "L1", "S1", "G1", options.opponentRef ?? "wolves"]
        : [null, null, null, null, null]),
      NOW + 4 * 86400,
      NOW + 4 * 86400 + 3600,
      ZONE,
      linked ? "league" : "manual",
    );
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('khl', 'L1', 'S1', 'wolves', 'Wolves', 'D1', 0)",
    );
    for (const [ref, name, games, goals, assists] of options.rows ?? [])
      sql.exec(
        "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES ('khl', 'L1', 'S1', 'D1', 'wolves', ?, ?, ?, ?, ?, ?, 0, 0)",
        ref,
        name,
        games,
        goals,
        assists,
        goals + assists,
      );
    for (const ref of options.ours ?? []) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", `p-${ref}`, ref);
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', ?, 't', 0)",
        `p-${ref}`,
        ref,
      );
    }
  });

const read = (
  rank: "player" | null = "player",
  person: string | undefined = "me",
) =>
  inServer((sql, core) => {
    const ctx: PlayerCtx = {
      core,
      sql,
      actorId: userId,
      actorName: "Skater",
      personId: person,
      rank: () => rank,
      now: NOW,
      zone: ZONE,
    };
    return playerRead(ctx, "game", { id: "g1" }) as PlayerGame | null;
  });

describe("Player game read: opponent", () => {
  it("carries the opponent's published lines for a team member", async () => {
    await seed({ rows: [["a", "Ann Frost", 8, 5, 4]] });
    const view = await read();
    expect(view?.opponent).toEqual({
      name: "Wolves",
      skaters: [
        { name: "Ann Frost", games: 8, goals: 5, assists: 4, points: 9 },
      ],
    });
  });

  it("keeps skaters with 3 games or more, by points, goals, name, at most 10", async () => {
    const rows: Line[] = [
      ["low", "Two Games", 2, 9, 9],
      ["b", "Bea", 3, 2, 1],
      ["c", "Cal", 3, 1, 2],
      ["d", "Abe", 3, 1, 2],
      ["top", "Zed", 5, 4, 4],
    ];
    for (let i = 0; i < 10; i++) rows.push([`f${i}`, `Filler ${i}`, 3, 0, 0]);
    await seed({ rows });
    const names = (await read())?.opponent?.skaters.map((s) => s.name);
    expect(names?.slice(0, 4)).toEqual(["Zed", "Bea", "Abe", "Cal"]);
    expect(names).toHaveLength(10);
    expect(names).not.toContain("Two Games");
  });

  it("never lists our own players", async () => {
    await seed({
      rows: [
        ["mine", "Our Guy", 9, 9, 9],
        ["a", "Ann", 4, 1, 1],
      ],
      ours: ["mine"],
    });
    expect((await read())?.opponent?.skaters.map((s) => s.name)).toEqual([
      "Ann",
    ]);
  });

  it("is null with no league link, no rows, or nothing that qualifies", async () => {
    await seed({ link: false, rows: [["a", "Ann", 9, 1, 1]] });
    expect((await read())?.opponent).toBeNull();
  });

  it("is null when the opponent has no rows", async () => {
    await seed();
    expect((await read())?.opponent).toBeNull();
  });

  it("is null when nobody has 3 games", async () => {
    await seed({ rows: [["a", "Ann", 2, 1, 1]] });
    expect((await read())?.opponent).toBeNull();
  });

  const askToSub = (personId: string) =>
    inServer((sql) => {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name) VALUES (?, 'Sub')",
        personId,
      );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', 'g1', 'skater', 'all', 'asking', 'me', 0)",
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('a1', ?, 0, 'asked', 0, ?)",
        personId,
        NOW + 86400,
      );
    });

  it("is not readable by someone off the team", async () => {
    await seed({ rows: [["a", "Ann", 9, 1, 1]] });
    expect(await read(null, undefined)).toBeNull();
  });

  it("is null for a team member whose rank is gone, though they were asked to sub", async () => {
    await seed({ rows: [["a", "Ann", 9, 1, 1]] });
    await askToSub("me");
    const view = await read(null);
    expect(view).not.toBeNull();
    expect(view?.opponent).toBeNull();
  });

  it("is null for someone only asked to sub for the game", async () => {
    await seed({ rows: [["a", "Ann", 9, 1, 1]] });
    await askToSub("sub");
    const view = await read("player", "sub");
    expect(view).not.toBeNull();
    expect(view?.opponent).toBeNull();
  });
});
