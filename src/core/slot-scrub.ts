import { DiscordError, discordRequest } from "../discord";
import { isSnowflake } from "../protocol";
import {
  clearStoredChannel,
  heldChannels,
  markRefused,
  REFUSED_RETRY_MS,
  recordVerified,
  refusedChannels,
  refusedRecently,
  resolvePending,
} from "./slots";

/**
 * The one-time check of channels stored before every slot save was checked: each id a slot
 * stores, or that was pending at the first wake after the deploy, and that was never verified is
 * read from Discord. One in this server is recorded as
 * verified; one in another server, or that Discord no longer has (404), is cleared. One that
 * Discord refuses (403) stays stored and unverified, and is read again after a day or when
 * settings are saved. A rate limit, an outage or a failed read leaves the id as it is and retries later.
 * Until an id is verified no slot resolves to it. The state lives in kv, so a restart or a
 * duplicate alarm resumes from what is stored.
 */
const SCRUB = "slot-scrub";
/** Discord reads per alarm tick. */
export const SCRUB_READS = 5;
/** The wait after a rate limit or an outage, unless Discord asks for longer. */
export const SCRUB_RETRY_MS = 60_000;
/** The wait between ticks while ids remain. */
const SCRUB_STEP_MS = 1_000;

type Storage = DurableObjectStorage;
type State = "done" | { next: number };

const pending = (storage: Storage) => [...heldChannels(storage)];
/** The pending ids not refused within the last day. */
const due = (storage: Storage) =>
  pending(storage).filter((id) => !refusedRecently(storage, id));

/** When the alarm must run for the scrub, or undefined once it has finished. */
export function scrubWake(storage: Storage): number | undefined {
  const state = storage.kv.get<State>(SCRUB);
  if (state === "done") return undefined;
  const held = pending(storage);
  if (!held.length) {
    storage.kv.put<State>(SCRUB, "done");
    return undefined;
  }
  if (due(storage).length) return state?.next ?? 0;
  const refused = refusedChannels(storage);
  return Math.min(...held.map((id) => (refused[id] ?? 0) + REFUSED_RETRY_MS));
}

/** One tick of the scrub: at most `SCRUB_READS` Discord reads. Never throws; answers the reads it made. */
export async function scrubSlotChannels(
  storage: Storage,
  guildId: string | undefined,
  token: string,
): Promise<number> {
  let reads = 0;
  const state = storage.kv.get<State>(SCRUB);
  if (state === "done" || (state && state.next > Date.now())) return reads;
  const later = (ms: number) => {
    storage.kv.put<State>(SCRUB, { next: Date.now() + ms });
    return reads;
  };
  try {
    const ids = due(storage);
    if (!ids.length) {
      if (!pending(storage).length) storage.kv.put<State>(SCRUB, "done");
      return reads;
    }
    if (!isSnowflake(guildId)) return later(SCRUB_RETRY_MS);
    for (const id of ids.slice(0, SCRUB_READS)) {
      let guild: string | undefined;
      let refused = false;
      reads++;
      try {
        const channel = await discordRequest<{ guild_id?: string }>(
          "GET",
          `/channels/${id}`,
          undefined,
          token,
        );
        // An empty answer proves nothing: read it again later.
        if (!channel) return later(SCRUB_RETRY_MS);
        guild = channel.guild_id;
      } catch (error) {
        refused = error instanceof DiscordError && error.status === 403;
        if (
          !(error instanceof DiscordError) ||
          (error.status !== 403 && error.status !== 404)
        )
          return later(
            Math.max(
              SCRUB_RETRY_MS,
              error instanceof DiscordError ? error.retryAfterMs : 0,
            ),
          );
      }
      // A save may have landed while Discord answered: act only on what is stored now.
      if (!pending(storage).includes(id)) continue;
      storage.transactionSync(() => {
        if (refused) markRefused(storage, id, Date.now());
        else if (guild === guildId) recordVerified(storage, [id]);
        else clearStoredChannel(storage, id);
        resolvePending(storage, id);
      });
    }
    if (due(storage).length) later(SCRUB_STEP_MS);
    else if (!pending(storage).length) storage.kv.put<State>(SCRUB, "done");
  } catch {
    later(SCRUB_RETRY_MS);
  }
  return reads;
}

/**
 * The sender's check of a post's channel that was never verified, with one Discord read. One in
 * this server is recorded as verified (true). One in another server, or that Discord no longer
 * has (404), is cleared wherever it is stored and its posts are turned off (false). One that
 * Discord refuses (403) stays, unverified: nothing is sent, its posts wait a day and it is read
 * again then (false). A rate limit, an outage or an empty answer throws, and the post waits.
 */
export async function verifyPostChannel(
  storage: Storage,
  guildId: string | undefined,
  token: string,
  id: string,
): Promise<boolean> {
  if (!isSnowflake(guildId)) throw new Error("Unknown server");
  if (refusedRecently(storage, id)) return false;
  let guild: string | undefined;
  let refused = false;
  try {
    const channel = await discordRequest<{ guild_id?: string }>(
      "GET",
      `/channels/${id}`,
      undefined,
      token,
    );
    if (!channel) throw new Error("Empty channel read");
    guild = channel.guild_id;
  } catch (error) {
    refused = error instanceof DiscordError && error.status === 403;
    if (
      !(error instanceof DiscordError) ||
      (error.status !== 403 && error.status !== 404)
    )
      throw error;
  }
  return storage.transactionSync(() => {
    if (refused) {
      const at = Date.now();
      markRefused(storage, id, at);
      storage.sql.exec(
        "UPDATE posts SET next_attempt = ? WHERE channel_id = ? AND active = 1",
        at + REFUSED_RETRY_MS,
        id,
      );
      return false;
    }
    if (guild === guildId) {
      recordVerified(storage, [id]);
      return true;
    }
    clearStoredChannel(storage, id);
    return false;
  });
}
