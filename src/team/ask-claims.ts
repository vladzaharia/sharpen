/**
 * A server's side of the asks across servers, and the only file that calls a person's AskLedger. Only Workshop
 * calls it, with the Discord id of whoever pressed or is asked; ReviewWorkshop passes no ledger. Nothing here
 * logs a person or an hour, and a ledger that does not answer within a second leaves the server to decide alone.
 */
import type { Env } from "../env";
import { tableExists } from "./games";
import { takesYes } from "./sub-asks";

type Ledgers = Pick<Env, "ASK_LEDGERS"> | undefined;
type Storage = Pick<DurableObjectStorage, "sql" | "kv">;

const WAIT = 1000;
const RETRY = 60_000;
const HOLD = 120;
const DAY = 86_400;
const ASK_NOTICE = /^sub:[0-9a-f-]{36}:\d{17,20}(?::\d+)?$/;

/** The ledger's answer, or undefined when there is none in time. A ledger that fails throws. */
async function inTime<T>(call: () => Promise<T>): Promise<T | undefined> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      call(),
      new Promise<undefined>((done) => {
        timer = setTimeout(done, WAIT);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The same for a caller that goes on without the ledger. */
async function within<T>(call: () => Promise<T>): Promise<T | undefined> {
  try {
    return await inTime(call);
  } catch {
    console.warn(JSON.stringify({ event: "ask_ledger_unavailable" }));
    return undefined;
  }
}

const ledger = (env: NonNullable<Ledgers>, discordId: string) =>
  env.ASK_LEDGERS.getByName(discordId);

/**
 * Takes the hour before the person's own yes. True when they said yes to another game then: nothing is answered,
 * and their next press says yes here all the same. The claim's id is stored before the call, so a repeat is the
 * same claim.
 */
export async function claimYes(
  storage: Storage,
  env: Ledgers,
  {
    askId,
    discordId,
    press,
    now,
  }: { askId: string; discordId: string; press: string; now: number },
): Promise<boolean> {
  const { sql } = storage;
  if (!env || !tableExists(sql, "sub_ask_claims")) return false;
  const game = sql
    .exec<{
      starts_at: number;
      ends_at: number;
      ask: string;
      state: string;
      asked_at: number | null;
      answered_by: string | null;
    }>(
      `SELECT g.starts_at, g.ends_at, a.state AS ask, p.state, p.asked_at, p.answered_by FROM sub_asks a JOIN games g ON g.id = a.game_id
       JOIN sub_ask_people p ON p.ask_id = a.id JOIN profiles r ON r.person_id = p.person_id
       WHERE a.id = ? AND r.discord_id = ?
         AND g.status = 'scheduled' AND g.starts_at > ?`,
      askId,
      discordId,
      now,
    )
    .toArray()[0];
  // A yes the server would take: theirs already, or one it can still write.
  if (
    !game ||
    !(game.state === "accepted" || (game.ask === "asking" && takesYes(game)))
  )
    return false;
  const held = sql
    .exec<{ id: string; state: string; press: string }>(
      "SELECT id, state, press FROM sub_ask_claims WHERE ask_id = ? AND discord_id = ?",
      askId,
      discordId,
    )
    .toArray()[0];
  if (held?.state === "held") return false;
  if (held?.state === "clash" && held.press === press) return true;
  const anyway = held?.state === "clash";
  const id = held?.id ?? crypto.randomUUID();
  sql.exec(
    `INSERT INTO sub_ask_claims (ask_id, discord_id, id, starts_at, ends_at, state, press, at)
     VALUES (?, ?, ?, ?, ?, 'claiming', ?, ?)
     ON CONFLICT (ask_id, discord_id) DO UPDATE SET starts_at = excluded.starts_at, ends_at = excluded.ends_at,
       state = 'claiming', press = excluded.press, at = excluded.at`,
    askId,
    discordId,
    id,
    game.starts_at,
    game.ends_at,
    press,
    now,
  );
  const said = await within(() =>
    ledger(env, discordId).claim(id, game.starts_at, game.ends_at, anyway),
  );
  if (said !== "clash") return false;
  sql.exec(
    "UPDATE sub_ask_claims SET state = 'clash' WHERE id = ? AND state = 'claiming' AND press = ?",
    id,
    press,
  );
  return true;
}

/** The press is over, whether it wrote the yes or not: its claim is now confirmed or released. */
export function pressOver(storage: Storage, askId: string, discordId: string) {
  if (!tableExists(storage.sql, "sub_ask_claims")) return;
  storage.sql.exec(
    "UPDATE sub_ask_claims SET state = 'written' WHERE ask_id = ? AND discord_id = ? AND state = 'claiming'",
    askId,
    discordId,
  );
}

type Claim = {
  id: string;
  ask_id: string;
  discord_id: string;
  starts_at: number;
  ends_at: number;
  state: string;
  at: number;
  game_starts: number | null;
  game_ends: number | null;
  stands: number;
};

/** What the stored yeses say the ledgers have not heard yet. */
function owed(sql: SqlStorage, now: number) {
  if (!tableExists(sql, "sub_ask_claims")) return { claims: [], counts: [] };
  const claims = sql
    .exec<Claim>(
      `SELECT c.id, c.ask_id, c.discord_id, c.starts_at, c.ends_at, c.state, c.at, g.starts_at AS game_starts, g.ends_at AS game_ends,
         EXISTS (SELECT 1 FROM sub_ask_people p JOIN profiles r ON r.person_id = p.person_id
           JOIN availability v ON v.game_id = a.game_id AND v.person_id = p.person_id
           WHERE p.ask_id = c.ask_id AND r.discord_id = c.discord_id AND p.state = 'accepted' AND v.status = 'in') AS stands
       FROM sub_ask_claims c LEFT JOIN sub_asks a ON a.id = c.ask_id
       LEFT JOIN games g ON g.id = a.game_id AND g.status = 'scheduled'`,
    )
    .toArray()
    .flatMap((claim) => {
      const over = (claim.game_ends ?? 0) < now;
      let act: "confirm" | "release" | "drop" | undefined;
      if (claim.state === "clash") act = over ? "drop" : undefined;
      else if (claim.stands && claim.game_starts !== null) {
        const moved =
          claim.starts_at !== claim.game_starts ||
          claim.ends_at !== claim.game_ends;
        if (claim.state !== "held" || moved) act = "confirm";
        else if (claim.ends_at < now - 2 * DAY) act = "drop";
      } else if (claim.state !== "claiming") act = "release";
      else if (claim.at < now - HOLD) act = "drop";
      return act ? [{ ...claim, act }] : [];
    });
  // Counted, never sent and no longer queued: withdrawn.
  const counts = sql
    .exec<{ id: string; discord_id: string }>(
      "SELECT id, discord_id FROM sub_ask_counts c WHERE sent = 0 AND NOT EXISTS (SELECT 1 FROM notices n WHERE n.id = c.id)",
    )
    .toArray();
  return { claims, counts };
}

/** When the alarm should next tell the ledgers what changed. */
export function claimsWake(storage: Storage, env: Ledgers, now: number) {
  if (!env) return [];
  const { claims, counts } = owed(storage.sql, Math.floor(now / 1000));
  return claims.length || counts.length
    ? [Math.max(now + 100, storage.kv.get<number>("ask-claims-retry") ?? 0)]
    : [];
}

/**
 * Confirms the yeses that were written, moves those whose game moved (without a verdict) and releases those taken
 * back, cancelled or never written. Answers with the moved games that now clash, for their subs alone.
 */
export async function settleClaims(
  storage: Storage,
  env: Ledgers,
  now = Date.now(),
) {
  const { sql, kv } = storage;
  const clashes: { askId: string; discordId: string }[] = [];
  if (!env || (kv.get<number>("ask-claims-retry") ?? 0) > now) return clashes;
  const { claims, counts } = owed(sql, Math.floor(now / 1000));
  const answers = await Promise.all([
    ...claims.map(async (claim) => {
      const { id, act, game_starts: from, game_ends: to } = claim;
      if (act === "confirm" && from !== null && to !== null) {
        const theirs = ledger(env, claim.discord_id);
        let said = await within(() => theirs.confirm(id, from, to));
        // The claim fell before it was confirmed: taken again. A moved game's is left, so an emptied ledger stays so.
        if (said === "none" && claim.state === "written")
          said = await within(async () => {
            await theirs.claim(id, from, to, true);
            return theirs.confirm(id, from, to);
          });
        if (said === "clash" && claim.state === "held")
          clashes.push({ askId: claim.ask_id, discordId: claim.discord_id });
        if (said)
          sql.exec(
            "UPDATE sub_ask_claims SET state = 'held', starts_at = ?, ends_at = ? WHERE id = ?",
            from,
            to,
            id,
          );
        return said;
      }
      const said =
        act === "drop" ||
        (await within(() => ledger(env, claim.discord_id).release(id)));
      if (said) sql.exec("DELETE FROM sub_ask_claims WHERE id = ?", id);
      return said;
    }),
    ...counts.map(async ({ id, discord_id }) => {
      const said = await within(() => ledger(env, discord_id).uncount(id));
      if (said) sql.exec("DELETE FROM sub_ask_counts WHERE id = ?", id);
      return said;
    }),
  ]);
  if (answers.every(Boolean)) kv.delete("ask-claims-retry");
  else kv.put("ask-claims-retry", now + RETRY);
  return clashes;
}

/** Before an ask is sent: false when the person's day is used up over all servers. */
export async function countAsk(
  storage: Storage,
  env: Ledgers,
  noticeId: string,
  discordId: string,
  now: number,
): Promise<boolean> {
  const { sql } = storage;
  if (!env || !ASK_NOTICE.test(noticeId) || !tableExists(sql, "sub_ask_counts"))
    return true;
  const room = await within(() => ledger(env, discordId).count(noticeId));
  if (room === false) return false;
  sql.exec("DELETE FROM sub_ask_counts WHERE at <= ?", now - DAY);
  sql.exec(
    "INSERT OR IGNORE INTO sub_ask_counts (id, discord_id, at, sent) VALUES (?, ?, ?, 0)",
    noticeId,
    discordId,
    now,
  );
  return true;
}

export function askSent(storage: Storage, noticeId: string) {
  if (ASK_NOTICE.test(noticeId) && tableExists(storage.sql, "sub_ask_counts"))
    storage.sql.exec(
      "UPDATE sub_ask_counts SET sent = 1 WHERE id = ?",
      noticeId,
    );
}

async function releaseHere(
  storage: Storage,
  env: Ledgers,
  discordId: string | null,
  now: number,
) {
  const { sql } = storage;
  if (!env || !tableExists(sql, "sub_ask_claims")) return;
  await Promise.all(
    sql
      .exec<{ id: string; discord_id: string }>(
        "SELECT id, discord_id FROM sub_ask_claims WHERE state <> 'clash' AND ends_at > ?1 AND (?2 IS NULL OR discord_id = ?2)",
        now,
        discordId,
      )
      .toArray()
      .map(({ id, discord_id }) =>
        within(() => ledger(env, discord_id).release(id)),
      ),
  );
  sql.exec(
    "DELETE FROM sub_ask_claims WHERE ?1 IS NULL OR discord_id = ?1",
    discordId,
  );
}

/** The server is being taken out: its yeses still to come are released. */
export const releaseClaims = (
  storage: Storage,
  env: Ledgers,
  now = Math.floor(Date.now() / 1000),
) => releaseHere(storage, env, null, now);

/**
 * A person removed from this server: the hours this server holds for them are released. Their ledger stays, since
 * they play on elsewhere.
 */
export async function releasePersonClaims(
  storage: Storage,
  env: Ledgers,
  discordId: string,
  now = Math.floor(Date.now() / 1000),
) {
  await releaseHere(storage, env, discordId, now);
  if (tableExists(storage.sql, "sub_ask_counts"))
    storage.sql.exec(
      "DELETE FROM sub_ask_counts WHERE discord_id = ?",
      discordId,
    );
}

export type NotedClaim = { id: string; discordId: string };

/** The hours this server holds for these people, noted before their rows go. */
export const notedClaims = (sql: SqlStorage, discordIds: readonly string[]) =>
  tableExists(sql, "sub_ask_claims")
    ? sql
        .exec<NotedClaim>(
          `SELECT id, discord_id AS discordId FROM sub_ask_claims
           WHERE state <> 'clash' AND discord_id IN (SELECT value FROM json_each(?))`,
          JSON.stringify(discordIds),
        )
        .toArray()
    : [];

/** Releases each noted hour by its name and nothing else of theirs. Without an answer it fails. */
export async function releaseNoted(
  env: NonNullable<Ledgers>,
  claims: readonly NotedClaim[],
) {
  for (const { id, discordId } of claims)
    if (!(await inTime(() => ledger(env, discordId).release(id))))
      throw new Error("A ledger did not answer.");
}

/** A deleted account: their ledgers are emptied. */
export async function emptyLedgers(
  storage: Storage,
  env: Ledgers,
  discordIds: readonly string[],
) {
  if (!env) return;
  const { sql } = storage;
  if (tableExists(sql, "sub_ask_claims"))
    for (const id of discordIds) {
      sql.exec("DELETE FROM sub_ask_claims WHERE discord_id = ?", id);
      sql.exec("DELETE FROM sub_ask_counts WHERE discord_id = ?", id);
    }
  await Promise.all(
    discordIds.map((id) => within(() => ledger(env, id).empty())),
  );
}
