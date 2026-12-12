import type { Env } from "../../env";
import { binaryString } from "./images";
import type { FeedRequest, FeedResponse } from "./provider";

type Stored = Omit<FeedResponse, "body"> & {
  accept: FeedRequest["accept"];
  cached?: boolean;
};
const MINUTE = 60_000;
const DELIVERY_ATTEMPTS = 12;
const IDENTITY = "guild_id=? AND job_id=? AND key=? AND response=?";

type Delivery = {
  guild_id: string;
  job_id: string;
  key: string;
  response: string;
  attempts: number;
  body: ArrayBuffer | null;
};

function feedResponse(row: Delivery): FeedResponse {
  const { accept, cached, ...meta } = JSON.parse(row.response) as Stored;
  if (!cached) return { ...meta, body: "" };
  if (!row.body) throw new Error("Missing league delivery body");
  const bytes = new Uint8Array(row.body);
  const body =
    accept === "image" || accept === "pdf"
      ? binaryString(bytes)
      : new TextDecoder().decode(bytes);
  return { ...meta, body };
}

/** A delivery owns the response its Workshop must receive, including across retries and feed restarts. */
export class FeedDeliveries {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS deliveries (guild_id TEXT NOT NULL, job_id TEXT NOT NULL, key TEXT NOT NULL, response TEXT NOT NULL, next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, saved_body BLOB, PRIMARY KEY(guild_id, job_id, key));",
    );
    if (
      !sql
        .exec(
          "SELECT 1 FROM pragma_table_info('deliveries') WHERE name='saved_body'",
        )
        .toArray().length
    )
      // Older outboxes referenced the current cache by key. A waiting Workshop requests
      // its page again if we can no longer identify the bytes its job originally received.
      sql.exec(`
        ALTER TABLE deliveries ADD COLUMN saved_body BLOB;
        DELETE FROM deliveries WHERE json_extract(response, '$.cached') = 1 AND NOT EXISTS (
          SELECT 1 FROM responses r WHERE r.key = deliveries.key AND r.body IS NOT NULL
            AND r.etag IS json_extract(response, '$.etag')
            AND r.last_modified IS json_extract(response, '$.lastModified')
            AND (r.fetched_at = json_extract(response, '$.fetchedAt') OR r.etag GLOB '"*"')
        );
      `);

    // Outstanding deliveries share the cache until their version is replaced or pruned.
    const retain = `UPDATE deliveries SET saved_body=OLD.body
      WHERE key=OLD.key AND saved_body IS NULL AND json_extract(response, '$.cached')=1;`;
    sql.exec(`
      CREATE INDEX IF NOT EXISTS deliveries_by_key ON deliveries(key);
      CREATE TRIGGER IF NOT EXISTS retain_delivery_body BEFORE UPDATE OF body ON responses
        WHEN OLD.body IS NOT NULL AND (NEW.body IS NULL OR OLD.body_hash IS NOT NEW.body_hash)
        BEGIN ${retain} END;
      CREATE TRIGGER IF NOT EXISTS retain_pruned_delivery_body BEFORE DELETE ON responses
        WHEN OLD.body IS NOT NULL BEGIN ${retain} END;
    `);
  }

  enqueue(guildId: string, jobId: string, response: Stored) {
    this.sql.exec(
      "INSERT OR REPLACE INTO deliveries(guild_id,job_id,key,response,next_attempt,attempts) VALUES (?,?,?,?,?,0)",
      guildId,
      jobId,
      response.key,
      JSON.stringify(response),
      Date.now(),
    );
  }

  forget(guildId: string, key: string) {
    this.sql.exec(
      "DELETE FROM deliveries WHERE guild_id=? AND key=?",
      guildId,
      key,
    );
  }

  nextAttempt() {
    return this.sql
      .exec<{ next: number | null }>(
        "SELECT MIN(next_attempt) AS next FROM deliveries",
      )
      .one().next;
  }

  async deliver(workshops: Env["WORKSHOPS"]) {
    const due = this.sql
      .exec<{ rowid: number }>(
        "SELECT rowid FROM deliveries WHERE next_attempt<=? ORDER BY next_attempt LIMIT 25",
        Date.now(),
      )
      .toArray();
    for (const { rowid } of due) {
      // Fetch one body at a time and skip a delivery forgotten while a previous Workshop was answering.
      const row = this.sql
        .exec<Delivery>(
          `SELECT d.guild_id,d.job_id,d.key,d.response,d.attempts,
           COALESCE(d.saved_body,r.body) AS body
         FROM deliveries d LEFT JOIN responses r ON r.key=d.key WHERE d.rowid=? AND d.next_attempt<=?`,
          rowid,
          Date.now(),
        )
        .toArray()[0];
      if (!row) continue;
      // A later response can replace this job's delivery during its RPC. Only acknowledge the version sent.
      const identity = [row.guild_id, row.job_id, row.key, row.response];
      try {
        const applied = await workshops
          .getByName(row.guild_id)
          .leagueResponse(row.job_id, feedResponse(row));
        if (!applied) throw new Error("Not applied");
      } catch {
        const attempts = row.attempts + 1;
        if (attempts < DELIVERY_ATTEMPTS) {
          console.warn(
            JSON.stringify({
              event: "league_delivery_retry",
              attempt: attempts,
            }),
          );
          this.sql.exec(
            `UPDATE deliveries SET attempts=?,next_attempt=? WHERE ${IDENTITY}`,
            attempts,
            Date.now() + Math.min(60 * MINUTE, MINUTE * 2 ** (attempts - 1)),
            ...identity,
          );
          continue;
        }
        console.error(
          JSON.stringify({ event: "league_delivery_dropped", attempts }),
        );
      }
      this.sql.exec(`DELETE FROM deliveries WHERE ${IDENTITY}`, ...identity);
    }
  }
}
