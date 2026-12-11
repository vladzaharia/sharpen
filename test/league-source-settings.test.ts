import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Profiles } from "../src/profiles";
import { teamModule } from "../src/team/module";
import { admin, workshop } from "./helpers";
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
});
