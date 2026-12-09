import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { HOLLOW_CATALOG, type HollowStock, INITIAL_HOLLOWS } from "./hollows";
import { InputError } from "./model";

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
  kind: "usage" | "unusage" | "replace" | "remaining" | "inventory";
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
      cycle_capacity: 320,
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
    ctx.storage.sql.exec(`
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
  async open(
    guildId: string,
    seed?: EquipmentSeed,
  ): Promise<EquipmentSnapshot> {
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
      return this.read();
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
      return true;
    });
    await this.arm();
    return claimed;
  }
  async attach(sourceGuildId: string, targetGuildId: string): Promise<boolean> {
    if (
      sourceGuildId !== targetGuildId &&
      this.ctx.storage.kv.get("exclusive-owner")
    )
      return false;
    if (
      !this.ctx.storage.sql
        .exec("SELECT guild_id FROM members WHERE guild_id=?", sourceGuildId)
        .toArray().length
    )
      return false;
    this.ctx.storage.transactionSync(() => {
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
  }
  async snapshot(guildId: string): Promise<EquipmentSnapshot> {
    this.member(guildId);
    return this.read();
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
      const payload = operation.payload;
      let error: string | undefined;
      if (operation.kind === "inventory") {
        const ids = payload.ids;
        if (
          !Array.isArray(ids) ||
          ids.some((id) => !HOLLOW_CATALOG.some((hollow) => hollow.id === id))
        )
          throw new InputError("Choose valid hollows.");
        for (const hollow of HOLLOW_CATALOG)
          this.ctx.storage.sql.exec(
            "UPDATE rings SET enabled=? WHERE id=?",
            Number(ids.includes(hollow.id)),
            hollow.id,
          );
      } else {
        const ring = this.ctx.storage.sql
          .exec<HollowStock>(
            "SELECT * FROM rings WHERE id=?",
            String(payload.hollow),
          )
          .toArray()[0];
        if (!ring) throw new InputError("Unknown hollow.");
        const generation = Number(payload.generation);
        if (operation.kind === "usage" || operation.kind === "unusage") {
          const sign = operation.kind === "usage" ? 1 : -1;
          const uses = Number(payload.uses),
            cycles = Number(payload.cycles);
          if (
            !Number.isInteger(uses) ||
            uses < 1 ||
            !Number.isInteger(cycles) ||
            cycles < 1 ||
            !Number.isInteger(generation) ||
            generation > ring.generation
          )
            throw new InputError("Invalid equipment usage.");
          if (generation === ring.generation)
            this.ctx.storage.sql.exec(
              "UPDATE rings SET ring_uses=MAX(0,ring_uses+?), cycles_used=MAX(0,cycles_used+?) WHERE id=?",
              sign * uses,
              sign * cycles,
              ring.id,
            );
          else if (
            !this.ctx.storage.sql
              .exec(
                "UPDATE history SET ring_uses=MAX(0,ring_uses+?), cycles_used=MAX(0,cycles_used+?) WHERE hollow_id=? AND generation=? RETURNING hollow_id",
                sign * uses,
                sign * cycles,
                ring.id,
                generation,
              )
              .toArray().length
          )
            throw new InputError("That ring generation was not found.");
          this.ctx.storage.sql.exec(
            "UPDATE rings SET uses=MAX(0,uses+?) WHERE id=?",
            sign * uses,
            ring.id,
          );
        } else if (generation !== ring.generation)
          error = "The ring changed in another server. Reopen its controls.";
        else if (operation.kind === "replace") {
          this.ctx.storage.sql.exec(
            "INSERT INTO history VALUES (?,?,?,?,?,?,?,?)",
            ring.id,
            ring.generation,
            ring.ring_uses,
            ring.cycles_used,
            ring.cycle_capacity,
            ring.installed_at,
            Number(payload.at),
            String(payload.actorId),
          );
          this.ctx.storage.sql.exec(
            "UPDATE rings SET generation=generation+1, ring_uses=0, cycles_used=0, installed_at=? WHERE id=?",
            Number(payload.at),
            ring.id,
          );
        } else if (operation.kind === "remaining") {
          const remaining = Number(payload.remaining);
          if (
            !Number.isInteger(remaining) ||
            remaining < 0 ||
            remaining > ring.cycle_capacity
          )
            throw new InputError("Invalid remaining ring life.");
          this.ctx.storage.sql.exec(
            "UPDATE rings SET cycles_used=? WHERE id=?",
            ring.cycle_capacity - remaining,
            ring.id,
          );
        }
      }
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
