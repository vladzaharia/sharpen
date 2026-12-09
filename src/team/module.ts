import type { Module } from "../core/module";
import { routeTeam, teamBroken, teamOwns, teamState } from "./discord";
import { leagueJobResponse, leagueWake, runLeagueJobs } from "./league/jobs";
import { teamProfileSection } from "./profile";
import { seedRules } from "./rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "./schema";

/** Team management. Off on every server until an administrator sets it up (design 7.1, 13.6). */
export const teamModule: Module = {
  id: "team",
  migrations: TEAM_SCHEMA_MIGRATIONS,
  enabled: (core) => teamState(core) !== "off" && !teamBroken(core),
  owns: teamOwns,
  route: routeTeam,
  posts: {},
  wake: (core) => leagueWake(core),
  tick: async (core) => {
    seedRules(core.storage);
    await runLeagueJobs(core);
  },
  league: (core, jobId, response) => leagueJobResponse(core, jobId, response),
  profileSection: (core, personId) => teamProfileSection(core, personId),
};
