import { gamedayTeam } from "../gameday";
import { rulesView } from "./api";

/** What a Captain, an Alternate or a manager acting for a team reads in Game Day: the published rules only. */
export function gamedayRules(
  sql: Pick<SqlStorage, "exec">,
  caller: Parameters<typeof gamedayTeam>[1],
  teamId: unknown,
) {
  gamedayTeam(sql, caller, teamId);
  return rulesView(sql, { administrator: false, manager: false }, {});
}
