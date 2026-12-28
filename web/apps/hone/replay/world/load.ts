// The game's record in the page: asked for, checked and held in memory only.
// Anything out of form means there is no record, never a broken page. Nothing
// goes into storage, the address or a log.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { tryIn } from "../../../../../src/core/game-clock";
import {
  MINUTE,
  maxId,
  type PathRow,
  RATE,
  type SentHead,
  type Shift,
  unpackPart,
  validSentHead,
} from "../../../../../src/team/coaching/record/form";
import {
  type GameRecord,
  openRecord,
} from "../../../../../src/team/coaching/record/judge";
import type { ReplayView } from "../../../../../src/team/coaching/replay-format";
import { ApiError } from "../../../../client";
import { type Asset, ReadContext, type ReadReplay } from "../context";
import { layers } from "./layers";
import { kitOf } from "./seen";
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
  paths: unknown;
  figures: Whose;
  today: Whose;
  /** The paths of the viewer's own sweater, whatever else they may see. */
  own: number[];
  /** The sweaters of ours that two wear at once. */
  twice: [color: number, number: number][];
  /** From this moment on a path is in other hands. */
  cuts: [path: number, moment: number][];
  /** The viewer's own, for staff the team's; none where they were not read. */
  shifts: Shift[];
};
/** No `numbers` when they did not come: that minute's sweaters are blank. */
type Minute = {
  places: unknown;
  movement?: unknown;
  numbers?: NumberRow[];
  /** Not held when it did not come: asked for again. */
  puck?: unknown;
};
export type Minutes = Map<number, Minute>;

type Answer = { [key: string]: unknown };

const whole = (v: unknown, from: number, to: number) =>
  Number.isInteger(v) && (v as number) >= from && (v as number) <= to;

/** One minute's rows. A row outside its minute is out of form; the game's last
 * moment counts to the last minute. */
function validNumbers(
  v: unknown,
  head: SentHead,
  minute: number,
): v is NumberRow[] {
  const from = minute * MINUTE;
  const to =
    minute === head.parts.places.files - 1
      ? head.seconds * RATE
      : from + MINUTE - 1;
  return (
    Array.isArray(v) &&
    v.length <= 20_000 &&
    v.every(
      (row: unknown) =>
        Array.isArray(row) &&
        row.length === 6 &&
        whole(row[0], 1, maxId) &&
        whole(row[1], 0, 99) &&
        whole(row[2], 1, 16) &&
        whole(row[4], from, to) &&
        whole(row[3], from, row[4]) &&
        whole(row[5], 0, 100),
    )
  );
}

/** Whose paths: everybody, or a list. Anything else is nobody. */
function whose(v: unknown): Whose {
  if (v === "all") return v;
  return Array.isArray(v) && v.every((id) => whole(id, 1, maxId))
    ? (v as number[])
    : [];
}

async function ask(
  read: ReadReplay,
  id: string,
  query: { record: string; minute?: number; more?: 1 },
  signal: AbortSignal,
) {
  const answer = await read(id, query as unknown as Asset, signal);
  if (!answer.ok) throw new Error("Refused");
  return answer;
}

/** The shifts this viewer is given, read once. A failure leaves none, never the
 * page. */
async function ownShifts(
  read: ReadReplay,
  id: string,
  head: SentHead,
  signal: AbortSignal,
): Promise<Shift[]> {
  if (!head.parts.shifts) return [];
  try {
    const file = await ask(read, id, { record: "shifts", more: 1 }, signal);
    const found = await unpackPart("shifts", await file.arrayBuffer(), head);
    return found as Shift[];
  } catch {
    return [];
  }
}

/** The head, the paths and the viewer's shifts. Throws on a head or paths out of form. */
export async function loadGame(
  read: ReadReplay,
  id: string,
  signal: AbortSignal,
): Promise<Game> {
  const answer: unknown = await (
    await ask(read, id, { record: "head", more: 1 }, signal)
  ).json();
  if (!answer || typeof answer !== "object") throw new Error("No record");
  const { figures, today, own, twice, cuts, ...head } = answer as Answer;
  if (!validSentHead(head)) throw new Error("No record");
  const file = await ask(read, id, { record: "paths" }, signal);
  const paths = await unpackPart("paths", await file.arrayBuffer(), head);
  const some = whose(own);
  const mine = some === "all" ? [] : some;
  return {
    head,
    paths,
    figures: whose(figures),
    today: whose(today),
    own: mine,
    twice: Array.isArray(twice) ? (twice as Game["twice"]) : [],
    cuts: Array.isArray(cuts) ? (cuts as Game["cuts"]) : [],
    shifts: await ownShifts(read, id, head, signal),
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

/** Nothing of the minute is left to ask for. */
const complete = (head: SentHead, one: Minute) =>
  !!one.numbers && (!head.parts.puck || one.puck !== undefined);

/** The minute at hand, the one before and the next one; the rest is let go.
 * The one before stays for what still shows of it: the trail, a player lost
 * over the edge, going back a few seconds. A neighbour that fails is left out;
 * the minute at hand failing throws. Numbers or a puck that fail are left out
 * alone and asked for again. Movement only for a reader who may have somebody's
 * figures. */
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
  const part = async (name: "places" | "movement" | "puck", minute: number) =>
    unpackPart(
      name,
      await (
        await ask(read, id, { record: name, minute }, signal)
      ).arrayBuffer(),
      head,
    );
  const worn = async (minute: number) => {
    try {
      const query = { record: "numbers", minute };
      const rows: unknown = await (await ask(read, id, query, signal)).json();
      return validNumbers(rows, head, minute) ? rows : undefined;
    } catch {
      return undefined;
    }
  };
  const puck = async (minute: number) => {
    try {
      return head.parts.puck && (await part("puck", minute));
    } catch {
      return undefined;
    }
  };
  const found = await Promise.allSettled(
    wanted.map(async (minute) => {
      const kept = held.get(minute);
      if (kept && complete(head, kept)) return kept;
      const [numbers, places, movement, dot] = await Promise.all([
        kept?.numbers ?? worn(minute),
        kept ? kept.places : part("places", minute),
        kept ? kept.movement : moving ? part("movement", minute) : undefined,
        kept?.puck ?? puck(minute),
      ]);
      return { places, movement, numbers, ...(dot ? { puck: dot } : {}) };
    }),
  );
  if (found[0]?.status !== "fulfilled") throw found[0]?.reason;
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
  const puck: { [minute: number]: unknown } = {};
  for (const [minute, one] of held) {
    places[minute] = one.places;
    if (one.movement) movement[minute] = one.movement;
    if (one.puck) puck[minute] = one.puck;
  }
  return openRecord(game.head, {
    places,
    ...(Object.keys(movement).length > 0 && { movement }),
    ...(Object.keys(puck).length > 0 && { puck }),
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

/** The film's true colors by color code. */
export type Kits = Partial<Record<number, string>>;
export function kitsOf({ sides, kits }: Pick<Game["head"], "sides" | "kits">) {
  const found: Kits = {};
  if (sides.a && kits?.a) found[sides.a] = kits.a;
  if (sides.b && kits?.b) found[sides.b] = kits.b;
  return found;
}

/** How a player looks at a moment: between two stretches, no number. */
export function looks(
  game: Pick<Game, "head" | "paths">,
  numbers: NumberRow[],
) {
  const paths = new Map((game.paths as PathList).map((row) => [row[0], row]));
  const stretches = new Map<number, NumberRow[]>();
  for (const row of numbers)
    stretches.set(row[0], [...(stretches.get(row[0]) ?? []), row]);
  const shirts = [game.head.sides.a, game.head.sides.b] as const;
  const kits = kitsOf(game.head);
  return (id: number, at: number): Look => {
    const m = Math.floor(at * RATE + 0.5);
    const path = paths.get(id);
    const worn = stretches.get(id)?.find((row) => m >= row[3] && m <= row[4]);
    const side = path?.[3] ?? null;
    const color = worn?.[2] ?? (side ? shirts[side === "a" ? 0 : 1] : null);
    return {
      side,
      kind: path?.[1] ?? "unknown",
      kindSure: path?.[2] ?? 0,
      color,
      kit: kitOf(kits, color),
      number: worn?.[1] ?? null,
      sure: worn?.[5] ?? 0,
    };
  };
}

/** Milliseconds a place gone to must stand before it is asked for: a drag passes
 * many, and each would count against what one person may read in an hour. */
const stands = 250;

/** A refusal for asking too often is kept, for what it says and how long. */
const why = (error: unknown) =>
  error instanceof ApiError && error.status === 429 ? error : true;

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
export function useRecord(
  id: string,
  now: number,
  playing = false,
  /** Counted up when the reader's own shifts changed: only those are read anew. */
  answers = 0,
  /** The film's span, where its index names one. */
  span?: ReplayView,
) {
  const read = useContext(ReadContext);
  const [game, setGame] = useState<{ id: string; game: Game }>();
  const [loaded, setLoaded] = useState<{
    id: string;
    record: GameRecord;
    held: Minutes;
    numbers: NumberRow[];
  }>();
  // The latest ask brought nothing for the moment at hand, or was refused.
  const [failed, fail] = useState<boolean | ApiError>(false);
  const refused = typeof failed === "object" ? failed : undefined;
  /** The refusal whose wait is over. */
  const [woken, wake] = useState<ApiError>();
  useEffect(() => {
    if (!refused) return;
    const timer = setTimeout(wake, refused.retryAfter ?? 60_000, refused);
    return () => clearTimeout(timer);
  }, [refused]);
  const [games, askGame] = useState(0);
  const [parts, askPart] = useState(0);
  const minute = Math.floor(Math.max(0, now || 0) / (MINUTE / RATE));
  const [stood, stand] = useState(minute);
  // Film that plays on into the next minute does not wait.
  const on = playing && minute === stood + 1;
  // The minute to ask for; none while the place still moves.
  const at = on || minute === stood ? minute : undefined;
  useEffect(() => {
    if (minute === stood) return;
    if (on) {
      stand(minute);
      return;
    }
    const timer = setTimeout(stand, stands, minute);
    return () => clearTimeout(timer);
  }, [minute, stood, on]);
  const mine = game?.id === id ? game.game : undefined;
  const ready = loaded?.id === id ? loaded : undefined;
  // What is held is read when the minute changes, and does not ask again.
  const kept = useRef<Minutes>(new Map());

  // biome-ignore lint/correctness/useExhaustiveDependencies: games asks again
  useEffect(() => {
    if (!read || !id) return;
    const stop = new AbortController();
    setGame(undefined);
    setLoaded(undefined);
    kept.current = new Map();
    fail(false);
    loadGame(read, id, stop.signal).then(
      (found) => stop.signal.aborted || setGame({ id, game: found }),
      // No record, whatever the reason.
      (error) => stop.signal.aborted || fail(why(error)),
    );
    return () => stop.abort();
  }, [read, id, games]);

  useEffect(() => {
    if (!read || !id || !answers) return;
    const stop = new AbortController();
    loadGame(read, id, stop.signal).then(
      ({ shifts, own }) =>
        stop.signal.aborted ||
        setGame(
          (held) => held && { ...held, game: { ...held.game, shifts, own } },
        ),
      // What was held stays: the page has the answer from the press itself.
      () => {},
    );
    return () => stop.abort();
  }, [read, id, answers]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: parts asks again
  useEffect(() => {
    if (!read || !mine) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    fail(false);
    if (at === undefined) return;
    const get = (tried: number) => {
      const again = () => {
        const wait = waits.at(tried);
        if (wait) timer = setTimeout(get, wait, tried + 1);
      };
      loadMinutes(read, id, mine, at, kept.current, stop.signal)
        .then((found) => {
          if (stop.signal.aborted) return;
          const { held, record } = fitting(mine, at, found);
          kept.current = held;
          const numbers = [...held.values()].flatMap((m) => m.numbers ?? []);
          setLoaded(record && { id, record, numbers, held });
          fail(!record);
          const partial = [...held.values()].some(
            (m) => !complete(mine.head, m),
          );
          if (partial || held.size < around(mine, at).length) again();
        })
        .catch((error) => {
          if (stop.signal.aborted) return;
          setLoaded(undefined);
          fail(why(error));
          again();
        });
    };
    get(0);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [read, id, mine, at, parts]);

  const retry = () => (mine ? askPart : askGame)((n) => n + 1);
  // What failed offline is asked for again once the page can reach it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry follows mine
  useEffect(() => {
    if (!failed || typeof document === "undefined") return;
    const back = () => {
      if (document.visibilityState !== "hidden") retry();
    };
    window.addEventListener("online", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("online", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [failed, mine]);

  const look = useMemo(
    () => (mine ? looks(mine, ready?.numbers ?? []) : nothing),
    [mine, ready],
  );
  const drawn = useMemo(
    () =>
      mine &&
      ready &&
      layers({
        record: ready.record,
        head: mine.head,
        paths: mine.paths as PathRow[],
        held: ready.held,
        mine: mine.own,
        twice: mine.twice,
        cuts: mine.cuts,
        shifts: mine.shifts,
        view: span,
      }),
    [mine, ready, span],
  );
  return {
    /** What the player draws from: trail, on, myShifts, held and puck. */
    layers: drawn,
    record: ready?.record,
    head: ready ? mine?.head : undefined,
    figures: mine?.figures ?? nobody,
    today: mine?.today ?? nobody,
    look,
    /** The record holds the minute of this moment. */
    known:
      !!ready &&
      !!mine &&
      ready.held.has(Math.min(minute, mine.head.parts.places.files - 1)),
    failed: !!failed,
    /** Why the last ask brought nothing, where there are words for it. */
    refused: refused && tryIn(refused.retryAfter),
    /** Asking again would only be refused. */
    waiting: !!refused && woken !== refused,
    retry,
  };
}
