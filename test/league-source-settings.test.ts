import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { effectiveScope } from "../src/team/league/jobs";
import { LEAGUE_SOURCES } from "../src/team/league/sources";
import { teamModule } from "../src/team/module";
import { admin, guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

/** L07: the settings and setup pages choose a team's league source and link; the read tells what the Fetch row may offer. */
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const URL = "https://krakenhockeyleague.com/team/11260?season=2143";
let sequence = 0;
const requestId = () =>
  `00000000-0000-4000-8000-${String(++sequence + 7000).padStart(12, "0")}`;
const member = {
  id: "100000000000000097",
  name: "Member",
  roles: [],
  permissions: "0",
};

const addTeam = (name: string) =>
  runInDurableObject(workshop(), (_, state) =>
    new Profiles(state.storage.sql).saveTeam({ name }),
  );
const set = (body: Record<string, unknown>) =>
  workshop().teamLeagueSourceSet(admin, { requestId: requestId(), ...body });

describe("league source settings", () => {
  it("offers the built-in sources and starts a team with none", async () => {
    const id = await addTeam("Blue Team");
    const view = await workshop().teamLeagueSources(admin);
    expect(view?.sources).toEqual([
      { id: "khl", name: "Kraken Hockey League" },
    ]);
    expect(view?.teams.find((team) => team.id === id)).toEqual({
      id,
      name: "Blue Team",
      source: "none",
      linked: null,
    });
    expect(view?.scoped).toBe(false);
  });

  it("is for managers only", async () => {
    expect(await workshop().teamLeagueSources(member)).toBeNull();
  });

  it("chooses a source with its link in one step, and shows the Fetch row once a team follows it", async () => {
    const id = await addTeam("Red Team");
    expect(await set({ teamId: id, source: "khl", url: URL })).toEqual({
      result: { changed: true },
    });
    const view = await workshop().teamLeagueSources(admin);
    expect(view?.teams.find((team) => team.id === id)?.source).toBe("khl");
    expect(view?.scoped).toBe(true);
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.sql
          .exec(
            "SELECT league_team_ref FROM team_league_links WHERE team_id = ?",
            id,
          )
          .toArray(),
      ),
    ).toEqual([{ league_team_ref: "11260" }]);
  });

  it("refuses a link the league does not name, and keeps the old choice", async () => {
    const id = await addTeam("Green Team");
    expect(await set({ teamId: id, source: "khl", url: "nonsense" })).toEqual({
      error: "Paste a league team link with its season.",
    });
    const view = await workshop().teamLeagueSources(admin);
    expect(view?.teams.find((team) => team.id === id)?.source).toBe("none");
  });

  it("stops syncing a team", async () => {
    const id = await addTeam("Gold Team");
    await set({
      teamId: id,
      source: "khl",
      url: URL.replace("11260", "11261"),
    });
    expect(await set({ teamId: id, source: "none" })).toEqual({
      result: { changed: true },
    });
    const view = await workshop().teamLeagueSources(admin);
    expect(view?.teams.find((team) => team.id === id)?.source).toBe("none");
  });

  const rolesServer = async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const settings =
        state.storage.kv.get<Record<string, unknown>>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...settings,
        captainRoleId: "300000000000000011",
        operatorRoleId: "300000000000000012",
      });
    });
  };
  const rank = (role: string) => ({
    id: "100000000000000096",
    name: "Someone",
    roles: [role],
    permissions: "0",
  });

  it("refuses a Captain, a Sharpener who is not a manager and a member of another server, on read and write", async () => {
    await rolesServer();
    const id = await addTeam("Locked Team");
    for (const actor of [
      rank("300000000000000011"),
      rank("300000000000000012"),
      member,
    ]) {
      expect(await workshop().teamLeagueSources(actor)).toBeNull();
      expect(
        await workshop().teamLeagueSourceSet(actor, {
          requestId: requestId(),
          teamId: id,
          source: "khl",
          url: URL,
        }),
      ).toEqual({ error: "Only a manager can change this." });
    }
    const view = await workshop().teamLeagueSources(admin);
    expect(view?.teams.find((team) => team.id === id)?.source).toBe("none");
  });

  it("refuses a link without a league", async () => {
    const id = await addTeam("Linkless Team");
    expect(await set({ teamId: id, source: "none", url: URL })).toEqual({
      error: "Choose a league.",
    });
    const links = await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec(
          "SELECT COUNT(*) AS n FROM team_league_links WHERE team_id = ?",
          id,
        )
        .one(),
    );
    expect(links.n).toBe(0);
  });

  it("refuses a Fetch change while no team follows a league, and takes it once one does", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE team_league_sources SET source = 'none'"),
    );
    const save = async () => {
      const outcome = await workshop().submitSettings(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "settings-section",
        section: "teams",
        values: { fetchScope: "schedule" },
      });
      return "error" in outcome ? outcome.error : "";
    };
    expect(await save()).toBe("Choose a league for a team first.");
    const id = await addTeam("Follower Team");
    await set({
      teamId: id,
      source: "khl",
      url: URL.replace("11260", "11280"),
    });
    expect(await save()).toBe("");
    // The scope the jobs use follows the same question.
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec("UPDATE team_league_sources SET source = 'none'"),
    );
    expect(
      await runInDurableObject(workshop(), (_, state) =>
        effectiveScope(
          { storage: state.storage, env: {} } as unknown as Core,
          "full",
        ),
      ),
    ).toBe("full");
  });

  const counts = (id: string) =>
    runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const n = (query: string) =>
        Number(Object.values(sql.exec(query, id).one())[0]);
      return {
        links: n("SELECT COUNT(*) FROM team_league_links WHERE team_id = ?"),
        games: n("SELECT COUNT(*) FROM games WHERE team_id = ?"),
        jobs: n("SELECT COUNT(*) FROM league_jobs WHERE team_id = ?"),
        alerts: n(
          "SELECT COUNT(*) FROM league_jobs WHERE team_id = ? AND state = 'failed'",
        ),
      };
    });

  it("stop then pick the league again leaves one link and the same work, and a repeated or second save changes nothing more", async () => {
    const id = await addTeam("Again Team");
    const link = URL.replace("11260", "11270");
    await set({ teamId: id, source: "khl", url: link });
    const first = await counts(id);
    expect(await set({ teamId: id, source: "none" })).toEqual({
      result: { changed: true },
    });
    expect(await set({ teamId: id, source: "khl", url: link })).toEqual({
      result: { changed: true },
    });
    expect(await counts(id)).toEqual(first);
    // The same request delivered twice runs once.
    const same = requestId();
    const send = () =>
      workshop().teamLeagueSourceSet(admin, {
        requestId: same,
        teamId: id,
        source: "khl",
        url: link,
      });
    const a = await send();
    expect(await send()).toEqual(a);
    // Two saves in a row with the same choice change nothing.
    expect(await set({ teamId: id, source: "khl", url: link })).toEqual({
      result: { changed: false },
    });
    expect(await set({ teamId: id, source: "khl" })).toEqual({
      result: { changed: false },
    });
    expect(await counts(id)).toEqual(first);
  });

  it("keeps a stored off in every case, so readers such as logos still see it", async () => {
    const read = () =>
      runInDurableObject(workshop(), (_, state) =>
        effectiveScope(
          { storage: state.storage, env: {} } as unknown as Core,
          "full",
        ),
      );
    await runInDurableObject(workshop(), (_, state) => {
      const settings =
        state.storage.kv.get<Record<string, unknown>>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...settings,
        team: { ...(settings.team as object), fetchScope: "off" },
      });
      state.storage.sql.exec("UPDATE team_league_sources SET source = 'none'");
    });
    expect(await read()).toBe("off");
    const id = await addTeam("Off Team");
    await set({
      teamId: id,
      source: "khl",
      url: URL.replace("11260", "11290"),
    });
    expect(await read()).toBe("off");
  });
});
