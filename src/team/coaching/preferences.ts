import { InputError } from "../../errors";
import { lineupSettings } from "../smartmatch/method";
import type { Factor } from "../smartmatch/sources";

type Sql = Pick<SqlStorage, "exec">;

import { factorKeys, factors, premiumFactor } from "./factors";
export function preferences(sql: Sql, teamId: string) {
  const row = sql
    .exec<{ data: string; revision: number }>(
      "SELECT data,revision FROM hone_options WHERE team_id=?",
      teamId,
    )
    .toArray()[0];
  const saved = row ? (JSON.parse(row.data) as { disabled: Factor[] }) : null;
  return { revision: row?.revision ?? 0, disabled: saved?.disabled ?? [] };
}

export function disabledFactors(sql: Sql, teamId: string) {
  return preferences(sql, teamId).disabled;
}

export function chooseFactors(
  sql: Sql,
  teamId: string,
  by: string,
  now: number,
  revision: unknown,
  input: unknown,
) {
  const { options, honePlusEnabled } = lineupSettings(sql, teamId);
  const before = preferences(sql, teamId);
  if (!options.honeEnabled || revision !== before.revision)
    throw new InputError("Settings changed. Refresh and try again.");
  if (
    !Array.isArray(input) ||
    input.some(
      (id) =>
        typeof id !== "string" ||
        !Object.hasOwn(factors, id) ||
        (!honePlusEnabled && premiumFactor(id as Factor)),
    )
  )
    throw new InputError("Choose SmartMatch inputs.");
  const disabled = factorKeys.filter((k) =>
    (premiumFactor(k) && !honePlusEnabled ? before.disabled : input).includes(
      k,
    ),
  );
  if (JSON.stringify(before.disabled) === JSON.stringify(disabled)) return;
  sql.exec(
    `INSERT INTO hone_options(team_id,data,revision,updated,actor) VALUES(?,?,?,?,?)
    ON CONFLICT(team_id) DO UPDATE SET data=excluded.data,revision=excluded.revision,updated=excluded.updated,actor=excluded.actor`,
    teamId,
    JSON.stringify({ disabled }),
    before.revision + 1,
    now,
    by,
  );
  sql.exec(
    "INSERT INTO team_audit (team_id, subject, before, after, actor_id, at) VALUES (?,?,?,?,?,?)",
    teamId,
    "smartmatch-inputs",
    JSON.stringify(before.disabled),
    JSON.stringify(disabled),
    by,
    now * 1000,
  );
}
