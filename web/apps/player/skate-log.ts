import type {
  PlayerSharpening,
  SharpeningHistoryRow,
} from "../../../src/player/views";

export const MAX_PAIR_NAME = 32;
export const MAX_INTERVAL = 999;
export const SKATE_CHANGE = "sharpen-skates";

type Pair = { id: string; name: string; interval: number };
export type SkatePairSummary = Pair & { count: number; dueKey?: string };
export type SkateEntry = {
  id: string;
  pairId: string;
  at: number;
} & ({ kind: "outing" } | { kind: "game" | "practice" | "cut"; ref: string });
export type SkateLog = { pairs: Pair[]; entries: SkateEntry[] };
type Source = Pick<
  PlayerSharpening,
  "appearances" | "history" | "historyTruncated" | "now"
>;

const uuid = (id: string) =>
  typeof id === "string" &&
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(id);
const validName = (name: string) =>
  typeof name === "string" &&
  name.length > 0 &&
  name.length <= MAX_PAIR_NAME &&
  name.trim() === name &&
  !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(name);
const validInterval = (value: number) =>
  Number.isInteger(value) && value >= 1 && value <= MAX_INTERVAL;
const validAt = (at: number) =>
  Number.isSafeInteger(at) && at > 0 && at <= 253402300799;

export function skateStorageKey(guildId: string, discordId: string) {
  if (!guildId || !discordId) throw new Error("Sign in to view your skates.");
  return `sharpen-skates:v1:${JSON.stringify([guildId, discordId])}`;
}

export function skateSnapshot(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

/** Distinguish an empty log from an unreadable one. Never overwrite the latter. */
export function parseSkates(raw: string | null | undefined): SkateLog | null {
  if (raw === null) return { pairs: [], entries: [] };
  if (!raw) return null;
  try {
    const { pairs, entries } = JSON.parse(raw) as SkateLog;
    if (!Array.isArray(pairs) || !Array.isArray(entries)) return null;
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const pair of pairs) {
      if (
        !uuid(pair.id) ||
        ids.has(pair.id) ||
        !validName(pair.name) ||
        names.has(pair.name.toLowerCase()) ||
        !validInterval(pair.interval)
      )
        return null;
      ids.add(pair.id);
      names.add(pair.name.toLowerCase());
    }
    const entryIds = new Set<string>();
    const refs = new Set<string>();
    for (const entry of entries) {
      if (
        !uuid(entry.id) ||
        ids.has(entry.id) ||
        entryIds.has(entry.id) ||
        !ids.has(entry.pairId) ||
        !validAt(entry.at)
      )
        return null;
      entryIds.add(entry.id);
      if (entry.kind === "outing") continue;
      if (
        !["game", "practice", "cut"].includes(entry.kind) ||
        typeof entry.ref !== "string" ||
        !entry.ref
      )
        return null;
      const ref =
        entry.kind === "cut"
          ? `cut:${entry.pairId}:${entry.ref}`
          : `game:${entry.ref}`;
      if (refs.has(ref)) return null;
      refs.add(ref);
    }
    return { pairs, entries };
  } catch {
    return null;
  }
}

export function pairSummaries(
  log: SkateLog,
  history: Source["history"] = [],
): SkatePairSummary[] {
  // With one pair, a sharpening at the shop starts the count before it is linked.
  const shop =
    log.pairs.length === 1
      ? history.find((row) => row.outcome === "sharpened")
      : undefined;
  return log.pairs.map(({ id, name, interval }) => {
    const entries = log.entries.filter((row) => row.pairId === id);
    let cut: SkateEntry | undefined;
    for (const row of entries)
      if (row.kind === "cut" && (!cut || row.at > cut.at)) cut = row;
    const count = entries.filter(
      (row) => row.kind !== "cut" && row.at > (cut?.at ?? shop?.at ?? 0),
    ).length;
    // Stable across reloads, renames and extra outings in the same sharpening cycle.
    const since = cut?.id ?? shop?.sessionId;
    const dueKey = since ? `${id}.${since}` : id;
    return {
      id,
      name,
      count,
      interval,
      ...(count >= interval ? { dueKey } : {}),
    };
  });
}

/** A synchronous, narrow view for device shortcuts and personal notifications. */
export function skatePairs(
  guildId: string,
  discordId: string,
  source?: Source,
): SkatePairSummary[] {
  if (!guildId || !discordId) return [];
  const log = parseSkates(skateSnapshot(skateStorageKey(guildId, discordId)));
  if (!log) return [];
  return source
    ? pairSummaries(reconcileCuts(log, source), source.history)
    : pairSummaries(log);
}

export function subscribeSkates(refresh: () => void) {
  window.addEventListener(SKATE_CHANGE, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(SKATE_CHANGE, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export async function writeSkates(
  key: string,
  before: string | null,
  log: SkateLog,
) {
  const save = () => {
    if (skateSnapshot(key) !== before)
      throw new Error("Your log changed. Reopen it and try again.");
    try {
      if (log.pairs.length) localStorage.setItem(key, JSON.stringify(log));
      else localStorage.removeItem(key);
    } catch {
      throw new Error("Couldn’t save on this device.");
    }
    window.dispatchEvent(new Event(SKATE_CHANGE));
  };
  if (navigator.locks) await navigator.locks.request(key, save);
  else save();
}

export const NAME_TAKEN = "Choose a different pair name.";

export function savePair(
  log: SkateLog,
  name: string,
  interval: number,
  id?: string,
): SkateLog {
  const pair = { id: id ?? crypto.randomUUID(), name: name.trim(), interval };
  if (!validName(pair.name))
    throw new Error(`Use a name up to ${MAX_PAIR_NAME} characters.`);
  if (!validInterval(interval))
    throw new Error(`Choose a whole number from 1 to ${MAX_INTERVAL}.`);
  if (
    log.pairs.some(
      (row) =>
        row.id !== id && row.name.toLowerCase() === pair.name.toLowerCase(),
    )
  )
    throw new Error(NAME_TAKEN);
  if (id && !log.pairs.some((row) => row.id === id))
    throw new Error("Choose a pair.");
  return {
    ...log,
    pairs: id
      ? log.pairs.map((row) => (row.id === id ? pair : row))
      : [...log.pairs, pair],
  };
}

export function removeFromLog(log: SkateLog, id: string): SkateLog {
  return {
    pairs: log.pairs.filter((row) => row.id !== id),
    entries: log.entries.filter((row) => row.id !== id && row.pairId !== id),
  };
}

const linked = (log: SkateLog, sessionId: string) =>
  log.entries.filter((row) => row.kind === "cut" && row.ref === sessionId);

/** Revoke an association if a shop correction invalidated the cut. Keep older
 * records beyond the server's history window or newer than this read. */
export function reconcileCuts(log: SkateLog, source: Source): SkateLog {
  const oldest = source.history.at(-1)?.at;
  const entries = log.entries.filter((entry) => {
    if (entry.kind !== "cut" || source.now < entry.at) return true;
    const row = source.history.find((row) => row.sessionId === entry.ref);
    if (!row)
      return (
        source.historyTruncated && oldest !== undefined && entry.at <= oldest
      );
    return (
      row.outcome === "sharpened" &&
      entry.at === row.at &&
      linked(log, entry.ref).length <= (row.pairs ?? 1)
    );
  });
  return entries.length === log.entries.length ? log : { ...log, entries };
}

export function suggestions(log: SkateLog, source: Source, pairId: string) {
  const games = (source.appearances ?? []).filter(
    ({ gameId, at }) =>
      at <= source.now &&
      !log.entries.some(
        (row) =>
          (row.kind === "game" || row.kind === "practice") &&
          row.ref === gameId,
      ),
  );
  const cuts = source.history.filter((row: SharpeningHistoryRow) => {
    if (row.outcome !== "sharpened" || row.at > source.now) return false;
    const used = linked(log, row.sessionId);
    return (
      used.length < (row.pairs ?? 1) &&
      !used.some((entry) => entry.pairId === pairId)
    );
  });
  return { games, cuts };
}

export type SkateChoice =
  | { kind: "outing"; at: number }
  | { kind: "game" | "cut"; ref: string; at: number }
  | { kind: "edit"; id: string; at?: number };

/** Everyone explicitly chooses a pair. A booking or an unverified clock time
 * can never stand in for a completed sharpening. */
export function saveSkate(
  log: SkateLog,
  source: Source,
  pairId: string,
  choice: SkateChoice,
  now: number,
): SkateLog {
  if (!log.pairs.some((row) => row.id === pairId))
    throw new Error("Choose a pair.");
  let entry: SkateEntry;
  if (choice.kind === "edit") {
    const old = log.entries.find((row) => row.id === choice.id);
    if (!old) throw new Error("Choose an entry.");
    if (
      old.kind === "cut" &&
      linked(log, old.ref).some(
        (row) => row.id !== old.id && row.pairId === pairId,
      )
    )
      throw new Error("Already linked to this pair.");
    entry =
      old.kind === "outing"
        ? { ...old, pairId, at: choice.at ?? old.at }
        : { ...old, pairId };
  } else {
    const base = { id: crypto.randomUUID(), pairId, at: choice.at };
    if (choice.kind === "outing") entry = { ...base, kind: "outing" };
    else {
      const { games, cuts } = suggestions(log, source, pairId);
      if (choice.kind === "game") {
        const game = games.find(
          (row) => row.gameId === choice.ref && row.at === choice.at,
        );
        if (!game) throw new Error("Choose another outing.");
        entry = {
          ...base,
          kind: game.practice ? "practice" : "game",
          ref: choice.ref,
        };
      } else {
        if (
          !cuts.some(
            (row) => row.sessionId === choice.ref && row.at === choice.at,
          )
        )
          throw new Error("Choose a completed sharpening.");
        entry = { ...base, kind: "cut", ref: choice.ref };
      }
    }
  }
  if (!validAt(entry.at) || entry.at > now)
    throw new Error("Choose a past date and time.");
  return {
    ...log,
    entries: [...log.entries.filter((row) => row.id !== entry.id), entry],
  };
}
