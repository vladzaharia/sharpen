import { InputError } from "../errors";

type Kind = "league" | "rulebook";
export function serverDefault(sql: Pick<SqlStorage, "exec">, kind: Kind) {
  return (
    sql
      .exec<{ choice: string; version: number }>(
        "SELECT choice, version FROM team_defaults WHERE kind=?",
        kind,
      )
      .toArray()[0] ?? { choice: "none", version: 0 }
  );
}

export function saveDefault(
  sql: SqlStorage,
  kind: Kind,
  choice: string,
  expected: unknown,
  actor: string,
  now: number,
  today: string,
) {
  const previous = serverDefault(sql, kind);
  if (previous.version !== expected)
    throw new InputError("The server default changed. Reload and try again.");
  if (previous.choice === choice) return false;
  sql.exec(
    `INSERT INTO team_defaults(kind,choice,version,set_by,set_at,from_date) VALUES (?,?,1,?,?,?)
    ON CONFLICT(kind) DO UPDATE SET choice=excluded.choice, version=team_defaults.version+1, set_by=excluded.set_by,set_at=excluded.set_at,from_date=excluded.from_date`,
    kind,
    choice,
    actor,
    now,
    today,
  );
  sql.exec(
    "INSERT INTO team_audit (subject,before,after,actor_id,at) VALUES (?,?,?,?,?)",
    `default:${kind}`,
    JSON.stringify(previous.choice),
    JSON.stringify(choice),
    actor,
    now * 1000,
  );
  return true;
}
