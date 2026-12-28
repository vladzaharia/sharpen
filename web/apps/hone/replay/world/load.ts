// The game's record in the page: asked for, checked and held in memory only.
// Anything out of form means there is no record, never a broken page. Nothing
// goes into storage, the address or a log.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { tryIn } from "../../../../../src/core/game-clock";
import {
  MINUTE,
  maxId,
  maxSide,
  type PartName,
  type PathRow,
  partBytes,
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
import { ApiError, isRefusal } from "../../../../client";
import type { RawTrack } from "../../../../ice/motion/stance";
import { ReadContext, type ReadReplay, type RecordAsset } from "../context";
import { readReplayFile } from "../media";
import { layers } from "./layers";
import { kitOf } from "./seen";
import type { Drawing, DrawingRequest } from "./stance";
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
        whole(row[2], 1, maxSide) &&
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
  query: RecordAsset,
  signal: AbortSignal,
) {
  const answer = await read(id, query, signal);
  if (!answer.ok) throw new ApiError("Refused", answer.status);
  return answer;
}

/** A scrub can abort a request after its headers arrive. Cancel the stream
 * too, with the same byte limit the unpacker enforces. */
async function packedPart(name: PartName, file: Response, signal: AbortSignal) {
  const blob = await readReplayFile(file, partBytes(name), signal);
  const bytes = await blob.arrayBuffer();
  signal.throwIfAborted();
  return bytes;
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
    const found = await unpackPart(
      "shifts",
      await packedPart("shifts", file, signal),
      head,
    );
    return found as Shift[];
  } catch (error) {
    if (isRefusal(error)) throw error;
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
  const paths = await unpackPart(
    "paths",
    await packedPart("paths", file, signal),
    head,
  );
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
      await packedPart(
        name,
        await ask(read, id, { record: name, minute }, signal),
        signal,
      ),
      head,
    );
  const worn = async (minute: number) => {
    try {
      const query: RecordAsset = { record: "numbers", minute };
      const rows: unknown = await (await ask(read, id, query, signal)).json();
      return validNumbers(rows, head, minute) ? rows : undefined;
    } catch (error) {
      if (isRefusal(error)) throw error;
      return undefined;
    }
  };
  const puck = async (minute: number) => {
    try {
      return head.parts.puck && (await part("puck", minute));
    } catch (error) {
      if (isRefusal(error)) throw error;
      return undefined;
    }
  };
  // One missing file only spoils its own minute. A refusal on *any* file,
  // even a neighbour, ends access immediately, regardless of completion order.
  const required = async (file: Promise<unknown>) => {
    try {
      return { value: await file };
    } catch (error) {
      if (isRefusal(error)) throw error;
      return { error };
    }
  };
  let failure: unknown;
  const found = await Promise.all(
    wanted.map(async (minute, index): Promise<Minute | undefined> => {
      const kept = held.get(minute);
      if (kept && complete(head, kept)) return kept;
      const [numbers, places, movement, dot] = await Promise.all([
        kept?.numbers ?? worn(minute),
        kept ? { value: kept.places } : required(part("places", minute)),
        kept
          ? { value: kept.movement }
          : moving
            ? required(part("movement", minute))
            : { value: undefined },
        kept?.puck ?? puck(minute),
      ]);
      if ("error" in places) {
        if (!index) failure = places.error;
        return;
      }
      if ("error" in movement) {
        if (!index) failure = movement.error;
        return;
      }
      return {
        places: places.value,
        movement: movement.value,
        numbers,
        ...(dot ? { puck: dot } : {}),
      };
    }),
  );
  if (!found[0]) throw failure;
  const minutes: Minutes = new Map();
  for (const [i, minute] of wanted.entries()) {
    const row = found[i];
    if (row) minutes.set(minute, row);
  }
  return new Map([...minutes].sort((a, b) => a[0] - b[0]));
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

export type BodyTrack = { id: number; goalie: boolean; track: RawTrack };
type DrawingMinute = {
  minute: number;
  places: unknown;
  stop: AbortController;
  rows?: Drawing[];
};

// Append only across a continuous sample boundary. A gap, a different role,
// or a cut even halfway between looks starts a new fit.
function joinDrawings(minutes: DrawingMinute[]): BodyTrack[] {
  const chains: Drawing[][] = [];
  const last = new Map<number, Drawing[]>();
  for (const page of minutes.toSorted((a, b) => a.minute - b.minute)) {
    for (const row of page.rows ?? []) {
      const chain = last.get(row.id);
      const tail = chain?.at(-1);
      if (
        chain &&
        tail &&
        tail.goalie === row.goalie &&
        tail.piece === row.piece &&
        tail.from + tail.xyz.length === row.from
      ) {
        chain.push(row);
      } else {
        const next = [row];
        chains.push(next);
        last.set(row.id, next);
      }
    }
  }
  return chains.map((chain) => {
    const first = chain[0] as Drawing;
    return {
      id: first.id,
      goalie: first.goalie,
      track: {
        from: first.from,
        rate: RATE / 2,
        xyz: chain.flatMap((r) => r.xyz),
        how: chain.flatMap((r) => r.marks),
        sure: chain.flatMap((r) => r.sure),
        skates: chain.flatMap((r) => r.skates),
        skatesSure: chain.flatMap((r) => r.skatesSure),
        head: chain.flatMap((r) => r.head),
        headSure: chain.flatMap((r) => r.headSure),
        anglesHow: chain.flatMap((r) => r.anglesHow),
        stick: {
          xyz: chain.flatMap((r) => r.stick),
          how: chain.flatMap((r) => r.stickMarks),
          sure: chain.flatMap((r) => r.stickSure),
        },
      },
    };
  });
}

async function readDrawings(
  read: ReadReplay,
  id: string,
  game: Game,
  page: DrawingMinute,
) {
  const {
    minute,
    places,
    stop: { signal },
  } = page;
  // SentHead omits drawing parts. Only the record endpoint knows which
  // bodies the current viewer can see, and checks again after the read.
  const response = await ask(read, id, { record: "body", minute }, signal);
  const packed = await packedPart("body", response, signal);
  const first = minute * MINUTE;
  const paths = (game.paths as PathRow[]).filter(
    ([, , , , , start, end]) => start < first + MINUTE && end >= first,
  );
  const worker = new Worker(new URL("./stance.ts", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise<Drawing[]>((resolve) => {
      signal.addEventListener("abort", () => resolve([]), { once: true });
      worker.onmessage = ({ data }: MessageEvent<Drawing[] | null>) =>
        resolve(data ?? []);
      worker.onerror = worker.onmessageerror = () => resolve([]);
      const message: DrawingRequest = {
        packed,
        minute,
        places,
        paths,
        head: game.head,
        cuts: game.cuts,
      };
      worker.postMessage(message, [packed]);
    });
  } finally {
    worker.terminate();
  }
}

function useDrawings(
  read: ReadReplay | undefined,
  id: string,
  game: Game | undefined,
  held: Minutes | undefined,
  minute: number,
  edge: number | undefined,
  denied: () => void,
) {
  const jobs = useRef(new Map<number, DrawingMinute>());
  const [loaded, setLoaded] = useState<{
    game: Game;
    pages: DrawingMinute[];
    tracks: BodyTrack[];
  }>();
  // A game object belongs to one replay and one ReadContext generation.
  // Leaving 3D drops even successfully loaded data.
  useEffect(() => {
    const pages = jobs.current;
    if (!game) setLoaded(undefined);
    return () => {
      for (const page of pages.values()) page.stop.abort();
      pages.clear();
    };
  }, [game]);

  useEffect(() => {
    if (!read || !game) return;
    const pages = jobs.current;
    const publish = () => {
      const ready = [...pages.values()].filter((p) => p.rows?.length);
      setLoaded(
        ready.length
          ? { game, pages: ready, tracks: joinDrawings(ready) }
          : undefined,
      );
    };
    let removed = false;
    for (const [n, page] of pages) {
      if (held?.get(n)?.places === page.places && Math.abs(n - minute) <= 1)
        continue;
      page.stop.abort();
      pages.delete(n);
      if (page.rows?.length) removed = true;
    }
    if (removed) publish();
    if (!held?.has(minute) || typeof Worker === "undefined") return;

    // The normal record reader already applies dwell to unresolved seeks.
    // Ask for a neighbour only on approach to that edge.
    for (const n of [minute, edge]) {
      if (n === undefined || pages.has(n)) continue;
      const known = held.get(n);
      if (!known) continue;
      const stop = new AbortController();
      const page: DrawingMinute = { minute: n, places: known.places, stop };
      pages.set(n, page);
      const ask = (attempt: number) => {
        if (stop.signal.aborted) return;
        readDrawings(read, id, game, page).then(
          (rows) => {
            if (stop.signal.aborted) return;
            page.rows = rows;
            if (rows.length) publish();
          },
          (error) => {
            if (stop.signal.aborted) return;
            if (isRefusal(error)) {
              for (const p of pages.values()) p.stop.abort();
              pages.clear();
              setLoaded(undefined);
              denied();
              return;
            }
            // ReplayAccess handles rate limits. Only retry transient errors
            // here. A withheld or missing minute stays blank.
            const delay = waits.at(attempt);
            if (!delay) return;
            if (
              error instanceof ApiError &&
              error.status < 500 &&
              error.status !== 408
            )
              return;
            const timer = setTimeout(ask, delay, attempt + 1);
            stop.signal.addEventListener("abort", () => clearTimeout(timer), {
              once: true,
            });
          },
        );
      };
      ask(0);
    }
  }, [game, held, id, read, minute, edge, denied]);

  // A minute boundary or an unrelated numbers retry must not invalidate a
  // still-authorized fit. Drop any stale result before the cleanup effect runs.
  if (!game || loaded?.game !== game || !held?.has(minute)) return;
  if (
    loaded.pages.every(
      (p) =>
        held.get(p.minute)?.places === p.places &&
        Math.abs(p.minute - minute) <= 1,
    )
  )
    return loaded.tracks;
}

// Seeing a teammate's figures does not make their path the viewer's.
// A change of wearer needs an explicitly personal shift at this moment.
function viewer(game: Game, record: GameRecord) {
  const changes = new Set(game.cuts.map(([path]) => path));
  const own = game.own.filter((id) => !changes.has(id));
  const shifts = game.shifts.filter((shift) => shift.mine);
  const sides = new Map(
    (game.paths as PathRow[]).map(([id, , , side]) => [id, side]),
  );
  const known = new Set(
    [...own.map((id) => sides.get(id)), ...shifts.map((s) => s.side)].filter(
      Boolean,
    ),
  );
  const ours = known.size === 1 ? known.values().next().value : undefined;
  return (at: number) => {
    const moment = Math.round(at * RATE);
    let mine: number | undefined;
    for (const shift of shifts) {
      if (moment < shift.on || moment > shift.off) continue;
      const id = shift.parts.find(
        ([, from, to]) => moment >= from && moment <= to,
      )?.[0];
      if (id !== undefined && record.show(id, at)) {
        if (mine !== undefined && mine !== id) return { ours };
        mine = id;
      }
    }
    if (mine === undefined)
      for (const id of own) {
        if (!record.show(id, at)) continue;
        if (mine !== undefined && mine !== id) return { ours };
        mine = id;
      }
    return {
      mine,
      ours: mine === undefined ? ours : (sides.get(mine) ?? ours),
    };
  };
}

/** The record of replay `id` around film time `now`, in seconds. */
export function useRecord(
  id: string,
  now: number,
  playing = false,
  three = false,
  unavailable?: () => void,
  /** Counted up when the reader's own shifts changed: only those are read anew. */
  answers = 0,
  /** The film's span, where its index names one. */
  span?: ReplayView,
) {
  const read = useContext(ReadContext);
  const [game, setGame] = useState<{
    id: string;
    read: ReadReplay;
    game: Game;
  }>();
  const [loaded, setLoaded] = useState<{
    game: Game;
    record: GameRecord;
    held: Minutes;
    numbers: NumberRow[];
  }>();
  // The latest ask brought nothing for the moment at hand, or was refused.
  const [failed, fail] = useState<boolean | ApiError | "denied">(false);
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
  const sent = game?.id === id && game.read === read ? game.game : undefined;
  const ready = loaded?.game === sent ? loaded : undefined;
  // My shifts change with an answer. What is held of the game is still the same.
  const [told, tell] = useState<Pick<Game, "shifts" | "own">>();
  const mine = useMemo(() => sent && { ...sent, ...told }, [sent, told]);
  // What is held is read when the minute changes, and does not ask again.
  const kept = useRef<Minutes>(new Map());

  const report = useRef(unavailable);
  useEffect(() => {
    report.current = unavailable;
  }, [unavailable]);
  const denied = useRef(() => {
    kept.current = new Map();
    setGame(undefined);
    setLoaded(undefined);
    fail("denied");
    report.current?.();
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: games asks again
  useEffect(() => {
    setGame(undefined);
    tell(undefined);
    setLoaded(undefined);
    kept.current = new Map();
    fail(false);
    if (!read || !id) return;
    const stop = new AbortController();
    loadGame(read, id, stop.signal).then(
      (found) => stop.signal.aborted || setGame({ id, read, game: found }),
      (error) => {
        if (stop.signal.aborted) return;
        if (isRefusal(error)) denied.current();
        else fail(why(error));
      },
    );
    return () => stop.abort();
  }, [read, id, games]);

  useEffect(() => {
    if (!read || !id || !answers) return;
    const stop = new AbortController();
    loadGame(read, id, stop.signal).then(
      ({ shifts, own }) => stop.signal.aborted || tell({ shifts, own }),
      (error) => {
        // What was held stays: the page has the answer from the press itself.
        if (!stop.signal.aborted && isRefusal(error)) denied.current();
      },
    );
    return () => stop.abort();
  }, [read, id, answers]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: parts asks again
  useEffect(() => {
    if (!read || !sent) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    fail(false);
    if (at === undefined) return;
    const get = (tried: number) => {
      const again = () => {
        const wait = waits.at(tried);
        if (wait) timer = setTimeout(get, wait, tried + 1);
      };
      loadMinutes(read, id, sent, at, kept.current, stop.signal)
        .then((found) => {
          if (stop.signal.aborted) return;
          const { held, record } = fitting(sent, at, found);
          kept.current = held;
          const numbers = [...held.values()].flatMap((m) => m.numbers ?? []);
          setLoaded(record && { game: sent, record, numbers, held });
          fail(!record);
          const partial = [...held.values()].some(
            (m) => !complete(sent.head, m),
          );
          if (partial || held.size < around(sent, at).length) again();
        })
        .catch((error) => {
          if (stop.signal.aborted) return;
          if (isRefusal(error)) return denied.current();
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
  }, [read, id, sent, at, parts]);

  const retry = () => (mine ? askPart : askGame)((n) => n + 1);
  // What failed offline is asked for again once the page can reach it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry follows mine
  useEffect(() => {
    if (!failed || failed === "denied" || typeof document === "undefined")
      return;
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
  const atHand = mine
    ? Math.min(minute, mine.head.parts.places.files - 1)
    : minute;
  const into = now - atHand * (MINUTE / RATE);
  const edge =
    into < 4 ? atHand - 1 : into > MINUTE / RATE - 4 ? atHand + 1 : undefined;
  const tracks = useDrawings(
    read,
    id,
    three ? sent : undefined,
    ready?.held,
    atHand,
    edge,
    denied.current,
  );
  const identify = useMemo(
    () => (mine && ready ? viewer(mine, ready.record) : undefined),
    [mine, ready],
  );
  const identity = identify?.(now);
  return {
    tracks,
    cuts: ready ? mine?.cuts : undefined,
    ours: identity?.ours,
    mine: identity?.mine,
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
