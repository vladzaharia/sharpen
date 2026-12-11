import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import {
  dashboardLink,
  featuresOf,
  leagueFeatures,
  sourceCapabilities,
  teamOffers,
} from "../src/team/league/offer";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

let sequence = 0;
/** A fresh server with the team schema. */
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(
    namespace().getByName(`league-offer-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      return run(state.storage.sql);
    },
  );

/** L08: what a team's league source offers is one answer, read here by every surface. */
const reader = (
  sql: SqlStorage,
  extra: { LEAGUE_SOURCES_OFF?: string } = {},
) => ({
  storage: { sql },
  env: extra,
});
const setup = (sql: SqlStorage) => {
  sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue'), ('t2', 'Red')");
};
const link = (sql: SqlStorage, team: string) =>
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', '2132', '1', 'm', 1)",
    team,
  );
const source = (sql: SqlStorage, team: string, id: string) =>
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, ?, 'm', 1)",
    team,
    id,
  );

describe("league features", () => {
  it("offers nothing to a team with no source, or with None", async () => {
    await inServer((sql) => {
      setup(sql);
      source(sql, "t2", "none");
      expect(leagueFeatures(reader(sql))).toMatchObject({
        page: false,
        sync: false,
        roster: false,
        logos: false,
        sources: [],
      });
      expect(dashboardLink(reader(sql), "t1").url).toMatch(/\/teams\/t1$/);
      expect(dashboardLink(reader(sql)).url).toMatch(/\/teams$/);
    });
  });

  it("shows the league page for a source but Sync now only for a linked team", async () => {
    await inServer((sql) => {
      setup(sql);
      source(sql, "t1", "khl");
      const bare = leagueFeatures(reader(sql), "t1");
      expect(bare.page).toBe(true);
      expect(bare.sync).toBe(false);
      expect(dashboardLink(reader(sql), "t1").url).toMatch(/\/league$/);
      link(sql, "t1");
      expect(leagueFeatures(reader(sql), "t1").sync).toBe(true);
      expect(leagueFeatures(reader(sql), "t2").page).toBe(false);
    });
  });

  it("stops offering a source that is switched off", async () => {
    await inServer((sql) => {
      setup(sql);
      source(sql, "t1", "khl");
      link(sql, "t1");
      const off = reader(sql, { LEAGUE_SOURCES_OFF: "khl" });
      expect(teamOffers(off).size).toBe(0);
      expect(leagueFeatures(off).page).toBe(false);
    });
  });

  it("derives each feature from the capabilities declared", () => {
    const base = { source: "x", name: "X", linked: true };
    expect(featuresOf([{ ...base, capabilities: ["schedule"] }])).toMatchObject(
      { page: true, sync: true, roster: false, logos: false },
    );
    expect(
      featuresOf([{ ...base, capabilities: ["roster", "logos"] }]),
    ).toMatchObject({ page: false, sync: false, roster: true, logos: true });
    expect(sourceCapabilities("khl")).toContain("roster");
    expect(sourceCapabilities("nothing")).toEqual([]);
  });
});
