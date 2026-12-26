import { DurableObject } from "cloudflare:workers";

/** A claim nobody confirmed falls. */
const HOLD = 120;
/** An entry goes this long after its hour. */
const KEPT = 2 * 86_400;
const DAY = 86_400;
/** One game's longest allowed length. */
const LONGEST = 240 * 60;
const CLAIMS = 50;
/** Asks a day over all servers. A server stops at its own three. */
const ASKS = 4;
const seconds = () => Math.floor(Date.now() / 1000);

/**
 * One person, named by their Discord id: the hours they said yes to as a sub, and how often they were asked today.
 * No server, team, rink, opponent or name is kept, and an object with nothing left deletes itself.
 */
export class AskLedger extends DurableObject {
  private sql() {
    const { sql } = this.ctx.storage;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, confirmed INTEGER NOT NULL, at INTEGER NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS asks (id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
    );
    const now = seconds();
    sql.exec(
      "DELETE FROM claims WHERE (confirmed = 0 AND at <= ?) OR ends_at <= ?",
      now - HOLD,
      now - KEPT,
    );
    sql.exec("DELETE FROM asks WHERE at <= ?", now - DAY);
    return sql;
  }

  private async settle() {
    const { storage } = this.ctx;
    const { at } = storage.sql
      .exec<{ at: number | null }>(
        "SELECT MIN(at) AS at FROM (SELECT CASE confirmed WHEN 0 THEN at + ? ELSE ends_at + ? END AS at FROM claims UNION ALL SELECT at + ? FROM asks)",
        HOLD,
        KEPT,
        DAY,
      )
      .one();
    if (at === null) await storage.deleteAll();
    else await storage.setAlarm(at * 1000);
  }

  /**
   * Takes an hour for a yes. "clash": another claim holds part of it, and nothing is taken unless `anyway`.
   * "none": outside what is kept, so the server decides alone.
   */
  async claim(
    id: string,
    from: number,
    to: number,
    anyway = false,
  ): Promise<"held" | "clash" | "none"> {
    const sql = this.sql();
    const some = (query: string, ...values: (string | number)[]) =>
      sql.exec(query, ...values).toArray().length > 0;
    let said: "held" | "clash" | "none" = "held";
    if (!some("SELECT 1 FROM claims WHERE id = ?", id)) {
      if (
        !(to > from && to - from <= LONGEST) ||
        sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM claims").one().n >=
          CLAIMS
      )
        said = "none";
      else if (
        !anyway &&
        some(
          "SELECT 1 FROM claims WHERE starts_at < ? AND ends_at > ? LIMIT 1",
          to,
          from,
        )
      )
        said = "clash";
      else
        sql.exec(
          "INSERT INTO claims (id, starts_at, ends_at, confirmed, at) VALUES (?, ?, ?, 0, ?)",
          id,
          from,
          to,
          seconds(),
        );
    }
    await this.settle();
    return said;
  }

  /** The server wrote the yes, or the game moved: the claim stays, at these hours. No verdict either way. */
  async confirm(id: string, from: number, to: number) {
    const sql = this.sql();
    let said: "held" | "clash" | "none" = "held";
    if (to > from && to - from <= LONGEST) {
      const found = sql.exec(
        "UPDATE claims SET confirmed = 1, starts_at = ?, ends_at = ? WHERE id = ?",
        from,
        to,
        id,
      ).rowsWritten;
      const other = sql.exec(
        "SELECT 1 FROM claims WHERE id <> ? AND starts_at < ? AND ends_at > ? LIMIT 1",
        id,
        to,
        from,
      );
      if (!found) said = "none";
      else if (other.toArray().length) said = "clash";
    }
    await this.settle();
    return said;
  }

  async release(id: string) {
    this.sql().exec("DELETE FROM claims WHERE id = ?", id);
    await this.settle();
    return true;
  }

  /** Counts an ask and answers in one call. The same request counts once; false when the day is used up. */
  async count(id: string) {
    const sql = this.sql();
    const known =
      sql.exec("SELECT 1 FROM asks WHERE id = ?", id).toArray().length > 0;
    const room =
      known ||
      sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM asks").one().n < ASKS;
    if (room && !known)
      sql.exec("INSERT INTO asks (id, at) VALUES (?, ?)", id, seconds());
    await this.settle();
    return room;
  }

  /** An ask withdrawn before it was sent. */
  async uncount(id: string) {
    this.sql().exec("DELETE FROM asks WHERE id = ?", id);
    await this.settle();
    return true;
  }

  async empty() {
    await this.ctx.storage.deleteAll();
    return true;
  }

  async alarm() {
    this.sql();
    await this.settle();
  }
}
