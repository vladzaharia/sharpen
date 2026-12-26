import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { InputError } from "./errors";
import {
  HOLLOW_CATALOG,
  type HollowStock,
  INITIAL_HOLLOWS,
  RING_CYCLE_CAPACITY,
} from "./hollows";
import { applyRingChange, type RingAction } from "./sharpening/ring-store";

export type RingHistory = {
  hollow_id: string;
  generation: number;
  ring_uses: number;
  cycles_used: number;
  cycle_capacity: number;
  installed_at: number;
  replaced_at: number;
  actor_id: string;
};
export type EquipmentSeed = { rings: HollowStock[]; history: RingHistory[] };
export type EquipmentSnapshot = EquipmentSeed & {
  revision: number;
  members: string[];
};
export type EquipmentOperation = {
  id: string;
  guildId: string;
  kind: RingAction;
  payload: Record<string, unknown>;
};

export function freshEquipment(owned = true): EquipmentSeed {
  return {
    rings: HOLLOW_CATALOG.map((hollow) => ({
      id: hollow.id,
      enabled: Number(owned && INITIAL_HOLLOWS.includes(hollow.id)),
      uses: 0,
      ring_uses: 0,
      cycles_used: 0,
      cycle_capacity: RING_CYCLE_CAPACITY,
      generation: 1,
      installed_at: Date.now(),
    })),
    history: [],
  };
}

export class EquipmentPool extends DurableObject<Env> {
  private notifying: Promise<void> | undefined;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.prepare();
  }
  private prepare() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS pool (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS members (guild_id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS rings (id TEXT PRIMARY KEY, enabled INTEGER, uses INTEGER, ring_uses INTEGER, cycles_used INTEGER, cycle_capacity INTEGER, generation INTEGER, installed_at INTEGER);
      CREATE TABLE IF NOT EXISTS history (hollow_id TEXT, generation INTEGER, ring_uses INTEGER, cycles_used INTEGER, cycle_capacity INTEGER, installed_at INTEGER, replaced_at INTEGER, actor_id TEXT, PRIMARY KEY(hollow_id,generation));
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notifications (guild_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    `);
  }
  private changed(exclude?: string) {
    this.ctx.storage.sql.exec("UPDATE pool SET revision=revision+1 WHERE id=1");
    this.ctx.storage.sql.exec(
      "INSERT INTO notifications(guild_id,revision,next_attempt) SELECT guild_id,(SELECT revision FROM pool),? FROM members WHERE guild_id<>? ON CONFLICT(guild_id) DO UPDATE SET revision=excluded.revision,next_attempt=excluded.next_attempt,attempts=0",
      Date.now(),
      exclude ?? "",
    );
  }
  private async arm() {
    const next = this.ctx.storage.sql
      .exec<{ next: number | null }>(
        "SELECT MIN(next_attempt) AS next FROM notifications",
      )
      .one().next;
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(Date.now() + 100, next));
  }
  private member(guildId: string) {
    if (
      !this.ctx.storage.sql
        .exec("SELECT guild_id FROM members WHERE guild_id=?", guildId)
        .toArray().length
    )
      throw new InputError(
        "This server is not connected to that equipment pool.",
      );
  }
  private read(): EquipmentSnapshot {
    return {
      rings: this.ctx.storage.sql
        .exec<HollowStock>("SELECT * FROM rings")
        .toArray(),
      history: this.ctx.storage.sql
        .exec<RingHistory>("SELECT * FROM history ORDER BY replaced_at DESC")
        .toArray(),
      revision: this.ctx.storage.sql
        .exec<{ revision: number }>("SELECT revision FROM pool WHERE id=1")
        .one().revision,
      members: this.ctx.storage.sql
        .exec<{ guild_id: string }>(
          "SELECT guild_id FROM members ORDER BY guild_id",
        )
        .toArray()
        .map((row) => row.guild_id),
    };
  }
  private owner() {
    return this.ctx.storage.sql
      .exec<{ owner: string }>("SELECT owner FROM pool WHERE id=1")
      .toArray()[0]?.owner;
  }
  private removed(guildId: string) {
    return this.ctx.storage.kv.get(`removed:${guildId}`) === true;
  }
  /** The servers using this pool's equipment, for the server that owns it. */
  async servers(ownerGuildId: string): Promise<string[]> {
    if (this.owner() !== ownerGuildId) return [];
    return this.ctx.storage.sql
      .exec<{ guild_id: string }>(
        "SELECT guild_id FROM members WHERE guild_id<>? ORDER BY guild_id",
        ownerGuildId,
      )
      .toArray()
      .map((row) => row.guild_id)
      .filter((guildId) => !this.removed(guildId));
  }
  /** The owner disconnects a server: its changes are refused now and it moves out on its next sync. */
  async remove(ownerGuildId: string, guildId: string): Promise<void> {
    if (this.owner() !== ownerGuildId || guildId === ownerGuildId)
      throw new InputError("Only the server that owns this equipment can.");
    this.ctx.storage.transactionSync(() => {
      this.member(guildId);
      this.ctx.storage.kv.put(`removed:${guildId}`, true);
      this.changed(ownerGuildId);
    });
    await this.arm();
  }
  /**
   * Set before a server joins another pool, so nothing joins it here while it goes. Two servers joining each
   * other at once are then both refused, or one is. `detach` and `stay` clear it.
   */
  async leaving(guildId: string): Promise<void> {
    this.ctx.storage.kv.put(`leaving:${guildId}`, true);
  }
  async stay(guildId: string): Promise<void> {
    this.ctx.storage.kv.delete(`leaving:${guildId}`);
  }
  async open(
    guildId: string,
    seed?: EquipmentSeed,
  ): Promise<EquipmentSnapshot & { removed?: boolean }> {
    return this.ctx.storage.transactionSync(() => {
      if (!this.ctx.storage.sql.exec("SELECT id FROM pool").toArray().length) {
        if (!seed || seed.rings.length !== HOLLOW_CATALOG.length)
          throw new InputError("Equipment has not been initialized.");
        this.ctx.storage.sql.exec("INSERT INTO pool VALUES (1,?,0)", guildId);
        this.ctx.storage.sql.exec("INSERT INTO members VALUES (?)", guildId);
        for (const ring of seed.rings)
          this.ctx.storage.sql.exec(
            "INSERT INTO rings VALUES (?,?,?,?,?,?,?,?)",
            ring.id,
            ring.enabled,
            ring.uses,
            ring.ring_uses,
            ring.cycles_used,
            ring.cycle_capacity,
            ring.generation,
            ring.installed_at,
          );
        for (const ring of seed.history)
          this.ctx.storage.sql.exec(
            "INSERT INTO history VALUES (?,?,?,?,?,?,?,?)",
            ring.hollow_id,
            ring.generation,
            ring.ring_uses,
            ring.cycles_used,
            ring.cycle_capacity,
            ring.installed_at,
            ring.replaced_at,
            ring.actor_id,
          );
      }
      this.member(guildId);
      return {
        ...this.read(),
        ...(this.removed(guildId) && { removed: true }),
      };
    });
  }
  async claimOwn(guildId: string, exclusive = false): Promise<boolean> {
    const claimed = this.ctx.storage.transactionSync(() => {
      const owner = this.ctx.storage.sql
        .exec<{ owner: string }>("SELECT owner FROM pool WHERE id=1")
        .toArray()[0]?.owner;
      if (
        owner !== guildId ||
        this.ctx.storage.sql
          .exec("SELECT guild_id FROM members WHERE guild_id<>?", guildId)
          .toArray().length
      )
        return false;
      if (
        this.ctx.storage.sql
          .exec(
            "INSERT OR IGNORE INTO members VALUES (?) RETURNING guild_id",
            guildId,
          )
          .toArray().length
      )
        this.changed();
      if (exclusive) this.ctx.storage.kv.put("exclusive-owner", guildId);
      this.ctx.storage.kv.delete("owner-deleted");
      this.ctx.storage.kv.delete(`leaving:${guildId}`);
      return true;
    });
    await this.arm();
    return claimed;
  }
  /** "member" refuses a join through a server that only uses this equipment. */
  async attach(
    sourceGuildId: string,
    targetGuildId: string,
  ): Promise<boolean | "member"> {
    if (sourceGuildId !== targetGuildId) {
      if (
        this.ctx.storage.kv.get("exclusive-owner") ||
        this.ctx.storage.kv.get(`leaving:${sourceGuildId}`)
      )
        return false;
      // Only the owner admits others; it may also return through any server that uses its equipment.
      const owner = this.owner();
      if (owner !== sourceGuildId && owner !== targetGuildId) return "member";
    }
    if (
      !this.ctx.storage.sql
        .exec("SELECT guild_id FROM members WHERE guild_id=?", sourceGuildId)
        .toArray().length
    )
      return false;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.delete(`removed:${targetGuildId}`);
      if (this.ctx.storage.kv.get("owner-deleted") === targetGuildId)
        this.ctx.storage.kv.delete("owner-deleted");
      if (
        this.ctx.storage.sql
          .exec(
            "INSERT OR IGNORE INTO members VALUES (?) RETURNING guild_id",
            targetGuildId,
          )
          .toArray().length
      )
        this.changed();
    });
    await this.arm();
    return true;
  }
  async detach(guildId: string): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        "DELETE FROM notifications WHERE guild_id=?",
        guildId,
      );
      this.ctx.storage.kv.delete(`removed:${guildId}`);
      this.ctx.storage.kv.delete(`leaving:${guildId}`);
      if (
        this.ctx.storage.sql
          .exec(
            "DELETE FROM members WHERE guild_id=? RETURNING guild_id",
            guildId,
          )
          .toArray().length
      )
        this.changed();
    });
    await this.arm();
    if (this.abandoned())
      await this.ctx.blockConcurrencyWhile(async () => {
        if (this.abandoned()) await this.empty();
      });
  }
  /** Nobody uses this equipment and the records of its owner were deleted. */
  private abandoned() {
    const owner = this.owner();
    return (
      owner !== undefined &&
      this.ctx.storage.kv.get("owner-deleted") === owner &&
      !this.used()
    );
  }
  private used() {
    return (
      this.ctx.storage.sql.exec("SELECT 1 FROM members LIMIT 1").toArray()
        .length > 0
    );
  }
  private async empty() {
    await this.ctx.storage.deleteAll();
    this.prepare();
  }
  /**
   * A server whose records are deleted leaves this equipment. Others keep it as it is, without the names of that
   * server's people. When nobody uses it and its owner is gone too, the pool is emptied. Can run twice.
   */
  async leaveForGood(guildId: string, people: string[]): Promise<void> {
    if (!guildId) throw new InputError("Choose a Discord server.");
    await this.detach(guildId);
    await this.ctx.blockConcurrencyWhile(async () => {
      const { sql, kv } = this.ctx.storage;
      const owner = this.owner();
      if (owner === guildId) kv.put("owner-deleted", owner);
      if (this.abandoned() || (!owner && !this.used())) {
        await this.empty();
        return;
      }
      this.ctx.storage.transactionSync(() => {
        sql.exec(
          "UPDATE history SET actor_id=NULL WHERE actor_id IN (SELECT value FROM json_each(?))",
          JSON.stringify(people),
        );
        sql.exec(
          "DELETE FROM operations WHERE substr(id,1,?)=?",
          guildId.length + 1,
          `${guildId}:`,
        );
      });
    });
  }
  /**
   * One person leaves one server's records here: their name on a ring change, and their ID inside this server's
   * receipts. Rings, counts and the other members stay as they are. Can run twice.
   */
  async forgetPeople(guildId: string, people: string[]): Promise<void> {
    if (!guildId) throw new InputError("Choose a Discord server.");
    const { sql } = this.ctx.storage;
    const renamed = this.ctx.storage.transactionSync(() => {
      for (const id of people)
        sql.exec(
          "UPDATE OR REPLACE operations SET id=replace(id,?1,'gone') WHERE substr(id,1,?2)=?3 AND instr(id,?1)>0",
          id,
          guildId.length + 1,
          `${guildId}:`,
        );
      // A ring change carries no server, so their name leaves every one of them.
      const { rowsWritten } = sql.exec(
        "UPDATE history SET actor_id=NULL WHERE actor_id IN (SELECT value FROM json_each(?))",
        JSON.stringify(people),
      );
      // A copy taken before this is older, and no member installs it.
      if (rowsWritten) this.changed();
      return rowsWritten > 0;
    });
    if (renamed) await this.arm();
  }
  async snapshot(guildId: string): Promise<EquipmentSnapshot> {
    this.member(guildId);
    return this.read();
  }
  /** Identify a pre-pool-id booking receipt by its original delivery id. An undone receipt cannot establish ownership. */
  async hasBookingUsage(
    guildId: string,
    bookingId: string,
    at: number,
  ): Promise<boolean> {
    this.member(guildId);
    const usage = `${guildId}:usage:${bookingId}:`;
    const undo = `${guildId}:unusage:${bookingId}:`;
    // Delivery keys end with an ASCII timestamp or UUID. Limit both index ranges to this booking.
    const latest = this.ctx.storage.sql
      .exec<{ id: string }>(
        `SELECT id FROM (
        SELECT id, rowid FROM operations WHERE id BETWEEN ? AND ?
        UNION ALL
        SELECT id, rowid FROM operations WHERE id BETWEEN ? AND ?
      ) ORDER BY rowid DESC LIMIT 1`,
        usage,
        `${usage}~`,
        undo,
        `${undo}~`,
      )
      .toArray()[0];
    return latest?.id === `${usage}${at}`;
  }
  async apply(
    operation: EquipmentOperation,
  ): Promise<{ error?: string; snapshot: EquipmentSnapshot }> {
    const result = this.ctx.storage.transactionSync(() => {
      this.member(operation.guildId);
      const seen = this.ctx.storage.sql
        .exec<{ result: string }>(
          "SELECT result FROM operations WHERE id=?",
          operation.id,
        )
        .toArray()[0];
      if (seen) return { ...JSON.parse(seen.result), snapshot: this.read() };
      if (this.removed(operation.guildId))
        return {
          error: "This server is no longer connected to that equipment.",
          snapshot: this.read(),
        };
      const { kind, payload } = operation;
      const reading = `reading:${payload.hollow}`;
      // A reading by hand, from any server, already counts the cycles before it.
      const counted =
        (kind === "usage" || kind === "unusage") &&
        Number(payload.at) <= (this.ctx.storage.kv.get<number>(reading) ?? 0);
      const error = applyRingChange(
        this.ctx.storage.sql,
        "pool",
        kind,
        counted ? { ...payload, cycles: 0 } : payload,
      );
      if (kind === "remaining" && !error)
        this.ctx.storage.kv.put(reading, Date.now());
      if (!error) this.changed(operation.guildId);
      this.ctx.storage.sql.exec(
        "INSERT INTO operations VALUES (?,?)",
        operation.id,
        JSON.stringify(error ? { error } : {}),
      );
      return { ...(error ? { error } : {}), snapshot: this.read() };
    });
    await this.arm();
    return result;
  }
  async alarm(): Promise<void> {
    if (!this.notifying)
      this.notifying = this.notifyMembers().finally(() => {
        this.notifying = undefined;
      });
    await this.notifying;
  }
  private async notifyMembers(): Promise<void> {
    for (const notification of this.ctx.storage.sql
      .exec<{ guild_id: string; revision: number; attempts: number }>(
        "SELECT * FROM notifications WHERE next_attempt<=? ORDER BY next_attempt LIMIT 20",
        Date.now(),
      )
      .toArray()) {
      try {
        await this.env.WORKSHOPS.getByName(
          notification.guild_id,
        ).refreshEquipment();
        this.ctx.storage.sql.exec(
          "DELETE FROM notifications WHERE guild_id=? AND revision=?",
          notification.guild_id,
          notification.revision,
        );
      } catch {
        this.ctx.storage.sql.exec(
          "UPDATE notifications SET next_attempt=?,attempts=attempts+1 WHERE guild_id=? AND revision=?",
          Date.now() +
            Math.min(60_000, 1000 * 2 ** Math.min(notification.attempts, 6)),
          notification.guild_id,
          notification.revision,
        );
      }
    }
    await this.arm();
  }
}
