import { sha256Hex } from "../../sha256";
import { refreshHone } from "../hone";
import { checkStudy } from "./study-store";

export type StudyBucket = Pick<R2Bucket, "get"> &
  Partial<Pick<R2Bucket, "list">>;
export const checkAfter = 86_400_000;
export class InterruptedRead extends Error {}
export type StudyInventory = { fingerprint: string; observations?: string };

// Restrict the inventory to one authorized recording and hash only the
// metadata consumed by a study. Never open movies or keep object names.
export async function inventory(
  bucket: StudyBucket,
  prefix: string,
  live: () => boolean,
) {
  if (!bucket.list) return;
  const rows: [string, string][] = [];
  let cursor: string | undefined;
  let observations: string | undefined;
  // 1,024 movies, their maps, the index and other annotations. Leave
  // headroom for short pages without allowing an unbounded listing.
  for (let page = 0; page < 8; page++) {
    if (!live()) return;
    let result: R2Objects;
    try {
      result = await bucket.list({ prefix, limit: 1000, cursor });
    } catch {
      throw new InterruptedRead();
    }
    if (!live()) return;
    for (const object of result.objects) {
      if (!object.key.startsWith(prefix)) continue;
      const name = object.key.slice(prefix.length);
      // A corrected coaching note should never retire a saved lesson,
      // a confirmed color or a draft pairing from the same recording.
      if (name === "observations.json") observations = object.etag;
      if (/^(?:\d{1,4}|index|plays|highlights)\.json$/.test(name))
        rows.push([name, object.etag]);
    }
    if (!result.truncated)
      return {
        fingerprint: sha256Hex(new TextEncoder().encode(JSON.stringify(rows))),
        observations,
      };
    if (!result.cursor || cursor === result.cursor) break;
    cursor = result.cursor;
  }
  throw new InterruptedRead();
}

type Versioned = {
  id: number;
  team_id: string;
  source: string;
  inventory: string | null;
  lease: number;
};
type Sql = Pick<SqlStorage, "exec">;

export function restartStudy(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  work: Versioned,
  now: number,
  fingerprint: string,
) {
  storage.transactionSync(() => {
    const sql = storage.sql;
    const old = sql
      .exec<{ motion: string | null }>(
        "DELETE FROM hone_studies WHERE id=? AND lease=? RETURNING motion",
        work.id,
        work.lease,
      )
      .toArray()[0];
    if (!old) return;
    // New id invalidates old cursors, selected plays and open confirmations.
    sql.exec(
      "INSERT INTO hone_studies(team_id,source,due,inventory) VALUES(?,?,?,?)",
      work.team_id,
      work.source,
      now,
      fingerprint,
    );
    if (old.motion) refreshHone(sql, Math.floor(now / 1000), work.team_id);
  });
}

export function claimCheck(sql: Sql, now: number) {
  return sql
    .exec<
      Versioned & {
        status: string;
        cursor: number;
        progress: string | null;
        manifest: string | null;
        observationTag: string | null;
      }
    >(
      `UPDATE hone_studies SET check_at=?1,lease=lease+1 WHERE id=(
    SELECT s.id ${checkStudy} AND s.check_at<=?2 ORDER BY s.check_at,s.id LIMIT 1)
    RETURNING id,team_id,source,inventory,lease,status,cursor,progress,manifest,
      CASE WHEN json_valid(lessons) THEN lessons->>'$.observations.tag' END observationTag`,
      now + 90000,
      now,
    )
    .toArray()[0];
}

export function checking(sql: Sql, work: Versioned) {
  return !!sql
    .exec(
      `SELECT 1 ${checkStudy} AND s.id=? AND s.lease=?`,
      work.id,
      work.lease,
    )
    .toArray().length;
}
