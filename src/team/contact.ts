import { sha256Hex } from "../sha256";

type Sql = Pick<SqlStorage, "exec">;

// Accounts own blocks, so linking a league player cannot move a preference to
// the new owner of a roster slot. Either direction stops personal contact.
export function contactLimits(sql: Sql, actorId?: string) {
  const rows = actorId
    ? sql
        .exec<{ id: string; person_id: string }>(
          `
    SELECT b.id, p.person_id FROM person_blocks b
    JOIN profiles p ON p.discord_id = CASE WHEN b.owner = ?1 THEN b.target ELSE b.owner END
    WHERE b.owner=?1 OR b.target=?1 ORDER BY b.id`,
          actorId,
        )
        .toArray()
    : [];
  return {
    people: new Set(rows.map((r) => r.person_id)),
    // This token is just a cache validator. The server always computes the
    // current set, and never accepts client-specified people or permissions.
    stamp: rows.length
      ? sha256Hex(
          new TextEncoder().encode(JSON.stringify([actorId, rows])),
        ).slice(0, 32)
      : undefined,
  };
}

export function hasBlocked(
  sql: Sql,
  ownerPerson: string,
  targetPerson: string,
) {
  if (ownerPerson === targetPerson) return false;
  return (
    sql
      .exec(
        `
    SELECT 1 FROM profiles o, profiles t, person_blocks b
    WHERE o.person_id=? AND t.person_id=? AND
      b.owner=o.discord_id AND b.target=t.discord_id LIMIT 1`,
        ownerPerson,
        targetPerson,
      )
      .toArray().length > 0
  );
}

/** Called again immediately before a personal delivery. */
export function cannotContact(sql: Sql, fromPerson: string, toPerson: string) {
  return (
    hasBlocked(sql, fromPerson, toPerson) ||
    hasBlocked(sql, toPerson, fromPerson)
  );
}
