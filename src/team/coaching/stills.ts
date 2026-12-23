import { filmLimits } from "./film-limits";
// A pack is every small picture of one clip or recording, end to end. It is
// optional: whatever is missing or malformed is left out.
export type StillSize = "s" | "l";
export type Still = [
  at: number,
  size: StillSize,
  offset: number,
  bytes: number,
];
export const clipStillBytes = 4 * 1024 ** 2;
export const replayStillBytes = 48 * 1024 ** 2;
export const clipStillLimit = 24;
const stillCap = { s: 64 * 1024, l: 512 * 1024 };

export function validStills(
  value: unknown,
  bytes: number,
  from: number,
  to: number,
  max: number,
): value is Still[] {
  if (!Array.isArray(value) || !value.length || value.length > max)
    return false;
  let end = 0;
  return value.every((entry) => {
    if (!Array.isArray(entry) || entry.length !== 4) return false;
    const [at, size, offset, length] = entry as unknown[];
    if (
      typeof at !== "number" ||
      !(at >= from && at <= to) ||
      (size !== "s" && size !== "l") ||
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      (offset as number) < end ||
      (length as number) < 1 ||
      (length as number) > stillCap[size]
    )
      return false;
    end = (offset as number) + (length as number);
    return end <= bytes;
  });
}

/** One picture asked for: a clip or a whole game, the moment's place, the size. */
export type StillAsk = {
  id: string;
  source: string;
  game: boolean;
  n: number;
  size: StillSize;
};
export type StillGrant = {
  id: string;
  key: string;
  offset: number;
  bytes: number;
};
export const stillsPerRequest = 24;
const largePerRequest = 4;
const gamesPerRequest = 4;

/** The exact list a page may ask for at once, or nothing. */
export function stillAsks(value: string): StillAsk[] | undefined {
  const ids = value.split(",", stillsPerRequest + 1);
  if (ids.length > stillsPerRequest || new Set(ids).size !== ids.length) return;
  const asks: StillAsk[] = [];
  for (const id of ids) {
    const match = /^([a-zA-Z0-9_-]{1,80})\.(0|[1-9]\d{0,2})\.([sl])$/.exec(id);
    if (!match || Number(match[2]) >= filmLimits.own) return;
    const source = match[1] as string;
    asks.push({
      id,
      source,
      game: source.startsWith("game-"),
      n: Number(match[2]),
      size: match[3] as StillSize,
    });
  }
  const games = new Set(asks.filter((a) => a.game).map((a) => a.source));
  if (
    games.size > gamesPerRequest ||
    asks.filter((a) => a.size === "l").length > largePerRequest
  )
    return;
  return asks;
}

/** The place of each pictured moment. One moment can have both sizes. */
export function stillMoments(pack: Still[]): Map<number, number> {
  const moments = new Map<number, number>();
  for (const [at] of pack) if (!moments.has(at)) moments.set(at, moments.size);
  return moments;
}

export function stillAt(
  pack: Still[],
  at: number | undefined,
  size: StillSize,
): { offset: number; bytes: number } | undefined {
  const found = pack.find((entry) => entry[0] === at && entry[1] === size);
  return found && { offset: found[2], bytes: found[3] };
}

export function savedStills(
  value: string | null,
  start: number,
  end: number,
): Still[] {
  if (!value) return [];
  try {
    const pack: unknown = JSON.parse(value);
    return validStills(pack, clipStillBytes, start, end, clipStillLimit)
      ? pack
      : [];
  } catch {
    return [];
  }
}
