import { gamedayTeam } from "../gameday";
import { rulesView } from "./api";
import { rulesFacts } from "./facts";

/** What a Captain, an Alternate or a manager acting for a team reads in Game Day: the published rules only. */
export function gamedayRules(
  sql: Pick<SqlStorage, "exec">,
  caller: Parameters<typeof gamedayTeam>[1],
  teamId: unknown,
  at: { now: number; zone: string },
) {
  const team = gamedayTeam(sql, caller, teamId);
  return {
    ...rulesView(sql, { administrator: false, manager: false }, {}),
    facts: rulesFacts(sql, { teamId: team, ...at }),
  };
}
