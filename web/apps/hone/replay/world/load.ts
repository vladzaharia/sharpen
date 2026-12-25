// The game's record in the page: asked for, checked and held in memory only.
// Anything out of form means there is no record, never a broken page. Nothing
// goes into storage, the address or a log.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  MINUTE,
  RATE,
  type SentHead,
  unpackPart,
  validSentHead,
} from "../../../../../src/team/coaching/record/form";
import {
  type GameRecord,
  openRecord,
} from "../../../../../src/team/coaching/record/judge";
import { type Asset, ReadContext, type ReadReplay } from "../context";
import type { Look, Whose } from "./view";

/** A stretch of a path under one number: tenths of a second, both included. */
export type NumberRow = [
  path: number,
  number: number,
  color: number,
  first: number,
  last: number,
  sure: number,
];
/** What one game's answers give, whichever minute is held. */
export type Game = {
  head: SentHead;
  numbers: NumberRow[];
  paths: unknown;
  figures: Whose;
  today: Whose;
};
type Minute = { places: unknown; movement?: unknown };
export type Minutes = Map<number, Minute>;

type Answer = { [key: string]: unknown };

const whole = (v: unknown, from: number, to: number) =>
  Number.isInteger(v) && (v as number) >= from && (v as number) <= to;

function validNumbers(v: unknown, seconds: number): v is NumberRow[] {
  const last = seconds * RATE;
  return (
    Array.isArray(v) &&
    v.length <= 20_000 &&
    v.every(
      (row: unknown) =>
        Array.isArray(row) &&
        row.length === 6 &&
        whole(row[0], 0, 1_000_000) &&
        whole(row[1], 0, 99) &&
        whole(row[2], 1, 16) &&
        whole(row[4], 0, last) &&
        whole(row[3], 0, row[4]) &&
        whole(row[5], 0, 100),
    )
  );
}

/** Whose paths: everybody, or a list. Anything else is nobody. */
function whose(v: unknown): Whose {
  if (v === "all") return v;
  return Array.isArray(v) && v.every((id) => whole(id, 1, 1_000_000))
    ? (v as number[])
    : [];
}

async function ask(
  read: ReadReplay,
  id: string,
  query: { record: string; minute?: number },
  signal: AbortSignal,
) {
  const answer = await read(id, query as unknown as Asset, signal);
  if (!answer.ok) throw new Error("Refused");
  return answer;
}

/** The head, the paths and the numbers. Throws on anything out of form. */
export async function loadGame(
  read: ReadReplay,
  id: string,
  signal: AbortSignal,
): Promise<Game> {
  const answer: unknown = await (
    await ask(read, id, { record: "head" }, signal)
  ).json();
  if (!answer || typeof answer !== "object") throw new Error("No record");
  const { figures, today, ...head } = answer as Answer;
  if (!validSentHead(head)) throw new Error("No record");
  const [paths, numbers] = await Promise.all([
    ask(read, id, { record: "paths" }, signal)
      .then((file) => file.arrayBuffer())
      .then((data) => unpackPart("paths", data, head)),
    ask(read, id, { record: "numbers" }, signal).then((file) => file.json()),
  ]);
  if (!validNumbers(numbers, head.seconds)) throw new Error("No record");
  return {
    head,
    paths,
    numbers,
    figures: whose(figures),
    today: whose(today),
  };
}

/** The minute at hand, then the one before and the next one. */
function around(game: Game, at: number): number[] {
  const count = game.head.parts.places.files;
  const hand = Math.min(Math.max(0, at), count - 1);
  return [hand, hand - 1, hand + 1].filter(
    (minute) => minute >= 0 && minute < count,
  );
}

/** The minute at hand, the one before and the next one; the rest is let go.
 * The one before stays for what still shows of it: the trail, a player lost
 * over the edge, going back a few seconds. A neighbour that fails is left out;
 * the minute at hand failing throws. Movement only for a reader who may have
 * somebody's figures. */
export async function loadMinutes(
  read: ReadReplay,
  id: string,
  game: Game,
  at: number,
  held: Minutes,
  signal: AbortSignal,
): Promise<Minutes> {
  const { head, figures } = game;
  const wanted = around(game, at);
  const moving =
    head.parts.movement && (figures === "all" || figures.length > 0);
  const part = async (name: "places" | "movement", minute: number) =>
    unpackPart(
      name,
      await (
        await ask(read, id, { record: name, minute }, signal)
      ).arrayBuffer(),
      head,
    );
  const found = await Promise.allSettled(
    wanted.map(async (minute) => {
      const kept = held.get(minute);
      if (kept) return kept;
      const [places, movement] = await Promise.all([
        part("places", minute),
        moving ? part("movement", minute) : undefined,
      ]);
      return { places, movement };
    }),
  );
  if (found[0]?.status !== "fulfilled") throw new Error("No record");
  return new Map(
    wanted
      .flatMap((minute, i): [number, Minute][] => {
        const one = found[i];
        return one?.status === "fulfilled" ? [[minute, one.value]] : [];
      })
      .sort((a, b) => a[0] - b[0]),
  );
}

export function open(game: Game, held: Minutes): GameRecord {
  const places: { [minute: number]: unknown } = {};
  const movement: { [minute: number]: unknown } = {};
  for (const [minute, one] of held) {
    places[minute] = one.places;
    if (one.movement) movement[minute] = one.movement;
  }
  return openRecord(game.head, {
    places,
    ...(Object.keys(movement).length > 0 && { movement }),
    paths: { 0: game.paths },
  });
}

/** The record of what fits together. A minute that does not is not held, so it
 * is asked for again; without the minute at hand there is no record. */
function fitting(game: Game, at: number, found: Minutes) {
  try {
    return { held: found, record: open(game, found) };
  } catch {
    let held: Minutes = new Map();
    let record: GameRecord | undefined;
    for (const minute of around(game, at)) {
      const one = found.get(minute);
      if (one)
        try {
          const next = new Map(held).set(minute, one);
          record = open(game, next);
          held = next;
        } catch {}
      if (!record) break;
    }
    return { held, record };
  }
}

/** Milliseconds before a minute that failed is asked for again. */
const waits = [2_000, 8_000, 30_000];

type PathList = [
  id: number,
  kind: Look["kind"],
  kindSure: number,
  side: Look["side"],
  sideSure: number,
  first: number,
  last: number,
][];

/** How a player looks at a moment: between two stretches, no number. */
export function looks(game: Game) {
  const paths = new Map((game.paths as PathList).map((row) => [row[0], row]));
  const stretches = new Map<number, NumberRow[]>();
  for (const row of game.numbers)
    stretches.set(row[0], [...(stretches.get(row[0]) ?? []), row]);
  const shirts = [game.head.sides.a, game.head.sides.b] as const;
  return (id: number, at: number): Look => {
    const m = Math.floor(at * RATE + 0.5);
    const path = paths.get(id);
    const worn = stretches.get(id)?.find((row) => m >= row[3] && m <= row[4]);
    const side = path?.[3] ?? null;
    return {
      side,
      kind: path?.[1] ?? "unknown",
      kindSure: path?.[2] ?? 0,
      color: worn?.[2] ?? (side ? shirts[side === "a" ? 0 : 1] : null),
      number: worn?.[1] ?? null,
      sure: worn?.[5] ?? 0,
    };
  };
}

const nobody: Whose = [];
const nothing = (): Look => ({
  side: null,
  kind: "unknown",
  kindSure: 0,
  color: null,
  number: null,
  sure: 0,
});

/** The record of replay `id` around film time `now`, in seconds. */
export function useRecord(id: string, now: number) {
  const read = useContext(ReadContext);
  const [game, setGame] = useState<{ id: string; game: Game }>();
  const [loaded, setLoaded] = useState<{
    id: string;
    record: GameRecord;
  }>();
  const minute = Math.floor(Math.max(0, now || 0) / (MINUTE / RATE));
  const mine = game?.id === id ? game.game : undefined;
  const ready = loaded?.id === id ? loaded : undefined;
  // What is held is read when the minute changes, and does not ask again.
  const kept = useRef<Minutes>(new Map());

  useEffect(() => {
    if (!read || !id) return;
    const stop = new AbortController();
    setGame(undefined);
    setLoaded(undefined);
    kept.current = new Map();
    loadGame(read, id, stop.signal).then(
      (found) => stop.signal.aborted || setGame({ id, game: found }),
      // No record, whatever the reason.
      () => {},
    );
    return () => stop.abort();
  }, [read, id]);

  useEffect(() => {
    if (!read || !mine) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const get = (tried: number) => {
      const again = () => {
        const wait = waits.at(tried);
        if (wait) timer = setTimeout(get, wait, tried + 1);
      };
      loadMinutes(read, id, mine, minute, kept.current, stop.signal)
        .then((found) => {
          if (stop.signal.aborted) return;
          const { held, record } = fitting(mine, minute, found);
          kept.current = held;
          setLoaded(record && { id, record });
          if (held.size < around(mine, minute).length) again();
        })
        .catch(() => {
          if (stop.signal.aborted) return;
          setLoaded(undefined);
          again();
        });
    };
    get(0);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [read, id, mine, minute]);

  const look = useMemo(() => (mine ? looks(mine) : nothing), [mine]);
  return {
    record: ready?.record,
    head: ready ? mine?.head : undefined,
    numbers: mine?.numbers ?? [],
    figures: mine?.figures ?? nobody,
    today: mine?.today ?? nobody,
    look,
  };
}
