import type { Module } from "../core/module";
import { routeTeam, teamBroken, teamOwns, teamState } from "./discord";
import { seedRules } from "./rules/store";
import { teamProfileSection } from "./profile";
import { TEAM_SCHEMA_MIGRATIONS } from "./schema";

/** Team management. Off on every server until an administrator sets it up (design 7.1, 13.6). */
export const teamModule: Module = {
  id: "team",
  migrations: TEAM_SCHEMA_MIGRATIONS,
  enabled: (core) => teamState(core) !== "off" && !teamBroken(core),
  owns: teamOwns,
  route: routeTeam,
  posts: {},
  wake: () => [],
  tick: async (core) => {
    seedRules(core.storage);
  },
  profileSection: (core, personId) => teamProfileSection(core, personId),
};
