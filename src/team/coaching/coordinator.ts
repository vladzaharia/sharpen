import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env";
import { sha256Hex } from "../../sha256";
import { iceRink } from "./ice-rinks";
import type { Dispatch } from "./jobs";

// One standard-4 container costs less by the day than the two smaller ones before it.
export const processorSlots = 1;
export type RecordingQuote = {
  state: "recording";
  key: string;
  venue: string;
  surface: string;
  view: "auto" | "pano";
  blocks: number[];
};

export function canonicalBlocks(job: Dispatch, quote: RecordingQuote) {
  const recording = job.request.recording;
  if (job.request.sessionId) {
    const sheet = recording && iceRink(recording);
    if (
      !sheet ||
      sheet.venueId !== quote.venue ||
      sheet.surfaceId !== quote.surface
    )
      return [];
  }
  const start = Math.floor(job.startsAt / 1800) * 1800;
  if (
    !recording ||
    recording.view !== quote.view ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(quote.key) ||
    !/^\d{1,15}$/.test(quote.venue) ||
    !/^\d{1,15}$/.test(quote.surface) ||
    !Array.isArray(quote.blocks) ||
    !quote.blocks.length ||
    quote.blocks.length !== job.quote.downloads ||
    start + 1800 * quote.blocks.length !==
      Math.ceil(job.endsAt / 1800) * 1800 ||
    quote.blocks[0] === undefined ||
    quote.blocks[0] > job.startsAt ||
    (quote.blocks.at(-1) ?? 0) + 1800 < job.endsAt ||
    !quote.blocks.every((v, i) => {
      const prior = quote.blocks[i - 1];
      return (
        Number.isSafeInteger(v * 1000) &&
        Math.abs(v - (start + 1800 * i)) <= 30 &&
        (prior === undefined || (v - prior > 1710 && v - prior <= 1800))
      );
    })
  )
    return [];
  // A claim is the team's own: another team entitled to the same ice may still record it.
  return quote.blocks.map((at) =>
    sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([
          job.guildId,
          job.teamId,
          Number(quote.venue),
          Number(quote.surface),
          quote.view,
          at,
        ]),
      ),
    ),
  );
}

type Lease = { until: number; recording: boolean; blocks?: string[] };
const untilExpiry = 181 * 86400000;

/** The installation has one LiveBarn subscription. This private object
 * serializes balance changes across all teams. Only opaque attempt ids and
 * hashes of each team's provider blocks are retained here. No footage and no
 * readable team identity. */
export class HoneCoordinator extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS blocks(
      hash TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS blocks_expiry ON blocks(expires)`);
  }
  private leases() {
    const now = Date.now();
    const leases =
      this.ctx.storage.kv.get<Record<string, Lease>>("leases") ?? {};
    for (const [key, l] of Object.entries(leases))
      if (l.until <= now) delete leases[key];
    return leases;
  }
  enter(token: string, recording: boolean, deadline: number) {
    const now = Date.now();
    if (
      !Number.isSafeInteger(deadline) ||
      deadline <= now ||
      deadline > now + 6 * 3600000
    )
      return false;
    const leases = this.leases();
    if (leases[token]) return true;
    if (
      Object.keys(leases).length >= processorSlots ||
      (recording && Object.values(leases).some((l) => l.recording))
    )
      return false;
    // Outlive a stopped runner and its last container inactivity window.
    leases[token] = { until: deadline + 120000, recording };
    this.ctx.storage.sql.exec("DELETE FROM blocks WHERE expires<=?", now);
    this.ctx.storage.kv.put("leases", leases);
    return true;
  }
  authorize(token: string, blocks: string[]) {
    const leases = this.leases();
    const slot = leases[token];
    if (
      !slot?.recording ||
      !blocks.length ||
      blocks.length > 8 ||
      new Set(blocks).size !== blocks.length ||
      blocks.some((h) => !/^[a-f0-9]{64}$/.test(h))
    )
      return false;
    if (slot.blocks)
      return JSON.stringify(slot.blocks) === JSON.stringify(blocks);
    const { storage } = this.ctx;
    if (
      storage.sql
        .exec(
          "SELECT 1 FROM blocks WHERE hash IN (SELECT value FROM json_each(?)) LIMIT 1",
          JSON.stringify(blocks),
        )
        .toArray().length
    )
      return false;
    storage.transactionSync(() => {
      for (const h of blocks)
        storage.sql.exec(
          "INSERT INTO blocks VALUES(?,?,?)",
          h,
          token,
          Date.now() + untilExpiry,
        );
      slot.blocks = blocks;
      storage.kv.put("leases", leases);
    });
    return true;
  }
  /** Only an explicit, confirmed unbilled suffix may be reused. A lost
   * acknowledgement leaves all blocks claimed, including after lease expiry. */
  release(token: string, downloads: number | null, finished: boolean) {
    const leases = this.leases();
    const slot = leases[token];
    if (!slot) return;
    const { storage } = this.ctx;
    storage.transactionSync(() => {
      if (
        slot.recording &&
        slot.blocks &&
        downloads !== null &&
        Number.isSafeInteger(downloads) &&
        downloads >= 0
      ) {
        for (const h of slot.blocks.slice(downloads))
          storage.sql.exec(
            "DELETE FROM blocks WHERE hash=? AND owner=?",
            h,
            token,
          );
      }
      if (finished) delete leases[token];
      else slot.recording = false;
      storage.kv.put("leases", leases);
    });
  }
}
