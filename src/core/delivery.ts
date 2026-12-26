import { POST_NOT_SENT } from "../copy";
import type { NoticeRing } from "../discord/rings";
import type { Message } from "../protocol";
import type { Module, Post } from "./module";

export type KindResult<T> =
  { ok: true; value: T } | { ok: false; error: unknown };

/** Runs one PostKind call for one post without side effects; a throw comes back as a value. */
export function callKind<T>(call: () => T): KindResult<T> {
  try {
    return { ok: true, value: call() };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Records a failed delivery attempt of a due post: logs it, counts the
 * attempt and backs the post off. Returns the time of the next attempt.
 * Call it once per due attempt, never while only computing the next wake.
 */
export function recordKindFailure(
  storage: DurableObjectStorage,
  post: Post,
  error: unknown,
): number {
  const retryAt =
    Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(post.attempts, 6));
  console.error(
    JSON.stringify({
      event: "post_render_failed",
      kind: post.kind,
      post: post.id,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  try {
    storage.sql.exec(
      "UPDATE posts SET next_attempt = ?, attempts = attempts + 1, last_error = ? WHERE id = ?",
      retryAt,
      POST_NOT_SENT,
      post.id,
    );
  } catch {
    // Recording is best effort; the stored wake time still bounds the retry.
  }
  return retryAt;
}

/** Names the message of a module post; the same (id, generation, channel) always gives the same nonce, so a message in another channel is never taken for it, so a POST repeated after a restart is deduplicated by Discord. 25 characters, base64url. */
export async function postNonce(
  id: string,
  generation: number,
  channel?: string,
) {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        channel ? `${id}:${generation}:${channel}` : `${id}:${generation}`,
      ),
    ),
  );
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
    .slice(0, 25);
}

/** Ids that are queued again once their message is out: each send is a new message to Discord. */
const SAID_AGAIN = /^(late:|test:|game:[^:]+:(lineup|moved):)/;
const saidKey = (id: string) => `notice-said:${id}`;
/** How often a notice with this id has been sent. It names the nonce, so a send repeated after a restart is still the same message. */
export const noticeSaid = (storage: DurableObjectStorage, id: string) =>
  storage.kv.get<number>(saidKey(id)) ?? 0;

/** A sent notice leaves the outbox. One rewritten while it was on its way stays and goes out next. */
export function dropSentNotice(
  storage: DurableObjectStorage,
  id: string,
  sent: string,
) {
  if (!SAID_AGAIN.test(id)) {
    storage.sql.exec("DELETE FROM notices WHERE id = ?", id);
    return;
  }
  storage.kv.put(saidKey(id), noticeSaid(storage, id) + 1);
  storage.sql.exec(
    "DELETE FROM notices WHERE id = ? AND message = ?",
    id,
    sent,
  );
}

/** Queues a DM in the outbox. `ring` says how it arrives; `startsAt` (epoch seconds) is the game or session it is about, which counts as day when it is close. The id always names the recipient for a team notice; a repeated id is ignored, or with `replace` rewrites the message while it is undelivered (the debounce). */
export function enqueueNotice(
  storage: { sql: Pick<SqlStorage, "exec"> },
  notice: {
    id: string;
    userId: string;
    message: Message;
    ring: NoticeRing;
    /** `null` where the message is about no game or session. */
    startsAt: number | null;
    module?: string;
    replace?: boolean;
    at?: number;
  },
) {
  storage.sql.exec(
    notice.replace
      ? "INSERT INTO notices (id, user_id, message, next_attempt, module, ring, starts_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET message = excluded.message, next_attempt = excluded.next_attempt, ring = excluded.ring, starts_at = excluded.starts_at"
      : "INSERT OR IGNORE INTO notices (id, user_id, message, next_attempt, module, ring, starts_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    notice.id,
    notice.userId,
    JSON.stringify(notice.message),
    notice.at ?? Date.now(),
    notice.module ?? "sharpening",
    notice.ring,
    notice.startsAt ?? null,
  );
}

type Backoff = { until: number; n: number };
const backoffKey = (module: string, step: string) =>
  `module-backoff:${module}:${step}`;
export const activeBackoff = (
  storage: DurableObjectStorage,
  module: string,
  step: string,
) => {
  const backoff = storage.kv.get<Backoff>(backoffKey(module, step));
  return backoff && backoff.until > Date.now() ? backoff : undefined;
};
/** Logs a module failure and sets the step's backoff: now + min(1 h, 1 min * 2^n). Returns when the step may run again. */
function failStep(
  storage: DurableObjectStorage,
  module: string,
  step: string,
  event: string,
  error: unknown,
): number {
  const previous = storage.kv.get<Backoff>(backoffKey(module, step))?.n ?? 0;
  const until =
    Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(previous, 6));
  console.error(
    JSON.stringify({
      event,
      module,
      step,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  try {
    storage.kv.put<Backoff>(backoffKey(module, step), {
      until,
      n: previous + 1,
    });
  } catch {
    // Best effort; the returned time still bounds this wake.
  }
  return until;
}
/** A module wake at or before now, or any module wake while a step is backed off, waits this long after the tick last ran, so work that a run leaves behind cannot spin the alarm. */
export const MODULE_TICK_INTERVAL_MS = 60_000;
const ranKey = (module: string, step: string) => `module-ran:${module}:${step}`;
const clearStep = (
  storage: DurableObjectStorage,
  module: string,
  step: string,
) => {
  if (storage.kv.get(backoffKey(module, step)) !== undefined)
    storage.kv.delete(backoffKey(module, step));
};

/** Runs one isolated step of a module's alarm work. Skipped while backed off; a throw is logged and backs the step off, and never propagates. */
export async function runModuleStep(
  storage: DurableObjectStorage,
  module: string,
  step: string,
  run: () => Promise<void>,
): Promise<void> {
  // A backed off tick still counts as run below, so the minute between wakes keeps counting.
  if (!activeBackoff(storage, module, step))
    try {
      await run();
      clearStep(storage, module, step);
    } catch (error) {
      failStep(storage, module, step, "module_tick_failed", error);
    }
  if (step !== "tick") return;
  try {
    storage.kv.put<number>(ranKey(module, step), Date.now());
  } catch {
    // Best effort; without it an overdue wake only fires at the usual 100 ms floor.
  }
}

/** The earliest end among a module's running step backoffs (not the wake step's own), or 0 when none runs. */
function earliestStepBackoff(storage: DurableObjectStorage, module: string) {
  const now = Date.now();
  let earliest = 0;
  for (const [key, value] of storage.kv.list<Backoff>({
    prefix: `module-backoff:${module}:`,
  }))
    if (key !== backoffKey(module, "wake") && value.until > now)
      earliest = earliest === 0 ? value.until : Math.min(earliest, value.until);
  return earliest;
}

/** The instants a module needs the alarm: its own wake() (backed off when it throws) and the end of a failed step's backoff. A time ahead keeps its time. One at or before now, or any while a step is backed off, waits one tick interval after the module's tick last ran; one that tick already left behind waits for the end of the backoff too. Never throws. */
export function moduleWake(
  storage: DurableObjectStorage,
  module: Module,
): number[] {
  const floor = earliestStepBackoff(storage, module.id);
  const times: number[] = floor ? [floor] : [];
  const wake = activeBackoff(storage, module.id, "wake");
  if (wake) return [...times, wake.until];
  try {
    const wakes = module.wake({ storage });
    clearStep(storage, module.id, "wake");
    const now = Date.now();
    const ran = storage.kv.get<number>(ranKey(module.id, "tick"));
    const settled = Math.max(
      now,
      ran === undefined ? 0 : ran + MODULE_TICK_INTERVAL_MS,
    );
    return [
      ...times,
      ...wakes.filter(Number.isFinite).map((t) => {
        // What the last tick has already left behind.
        if (t <= (ran ?? 0)) return Math.max(floor, settled);
        return floor || t <= now ? Math.max(t, settled) : t;
      }),
    ];
  } catch (error) {
    return [
      ...times,
      failStep(storage, module.id, "wake", "module_wake_failed", error),
    ];
  }
}
