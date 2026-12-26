/**
 * Who was removed from this server and has not come back: a salted mark of the Discord ID and nothing
 * else. Only their own press or a write lifts it (`Profiles.press`); no read, sync or start does.
 */
import { hex } from "../bytes";
import { isSnowflake } from "../protocol";
import { sha256 } from "../sha256";

type Sql = DurableObjectStorage["sql"];

/** One per server. It never leaves this store. */
function salt(sql: Sql) {
  sql.exec(
    "INSERT OR IGNORE INTO removed_salt (id, salt) VALUES (1, ?)",
    crypto.randomUUID(),
  );
  return sql
    .exec<{ salt: string }>("SELECT salt FROM removed_salt WHERE id = 1")
    .one().salt;
}

const markOf = (sql: Sql, discordId: string) =>
  hex(sha256(new TextEncoder().encode(JSON.stringify([salt(sql), discordId]))));

const hasBlocks = (sql: Sql) =>
  sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'person_blocks'").toArray()
    .length > 0;

export function isKeptAway(sql: Sql, discordId: string): boolean {
  // Nobody was removed: no salt is made and nothing is hashed.
  if (!sql.exec("SELECT 1 FROM removed_people LIMIT 1").toArray().length)
    return false;
  return (
    sql
      .exec(
        "SELECT 1 FROM removed_people WHERE mark = ?",
        markOf(sql, discordId),
      )
      .toArray().length > 0
  );
}

/**
 * Marks every Discord ID among `ids`; the others get no mark. A block made against them is taken
 * off `person_blocks` and kept under the mark, so this runs before their `profiles` row is deleted:
 * the block would go with it.
 */
export function keepAway(sql: Sql, ids: readonly string[]) {
  for (const id of ids.filter(isSnowflake)) {
    const mark = markOf(sql, id);
    sql.exec("INSERT OR IGNORE INTO removed_people (mark) VALUES (?)", mark);
    if (!hasBlocks(sql)) continue;
    sql.exec(
      `INSERT INTO removed_blocks (id, owner, mark, source, blocked_at)
       SELECT id, owner, ?, source, blocked_at FROM person_blocks WHERE target = ?`,
      mark,
      id,
    );
    sql.exec("DELETE FROM person_blocks WHERE target = ?", id);
  }
}

/**
 * Lets them back in. `make` saves their new, empty record; the blocks against them stand again
 * right after it, before anything else of theirs is saved. False when they were not kept away.
 */
export function liftMark(sql: Sql, discordId: string, make: () => void) {
  if (!isKeptAway(sql, discordId)) return false;
  const mark = markOf(sql, discordId);
  sql.exec("DELETE FROM removed_people WHERE mark = ?", mark);
  make();
  if (hasBlocks(sql)) {
    sql.exec(
      `INSERT OR IGNORE INTO person_blocks (id, owner, target, source, blocked_at)
       SELECT id, owner, ?1, source, blocked_at FROM removed_blocks WHERE mark = ?2 AND owner <> ?1`,
      discordId,
      mark,
    );
    sql.exec("DELETE FROM removed_blocks WHERE mark = ?", mark);
  }
  return true;
}
