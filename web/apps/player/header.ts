import type { MyTeam, PlayerMe, Read } from "./api";
import { profileTeams } from "./teams";

/** What Stride's header says about the person: their name, number and teams. */
export type PlayerHeader = Pick<
  PlayerMe,
  "personId" | "name" | "numeral" | "timeZone"
> & {
  teams: MyTeam[];
  /** The teams of the roster, also before the person may open their games. */
  memberships: MyTeam[];
};

export const headerOf = (me: Read<PlayerMe>): Read<PlayerHeader> => ({
  csrf: me.csrf,
  guildId: me.guildId,
  serverClock: me.serverClock,
  personId: me.personId,
  name: me.name,
  numeral: me.numeral,
  timeZone: me.timeZone,
  teams: me.teams,
  memberships: profileTeams(me),
});
