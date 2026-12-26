// The form of a game's record, and the checks every file of it passes.
// video/vision/record/form.py holds the same types, limits and checks. A change
// goes into both, and into the made-up record both are tested on.

export type Side = "a" | "b" | null;
/** other: a coach on the ice. */
export type Kind = "skater" | "goalie" | "official" | "other" | "unknown";
export type XY = [x: number, y: number];
export type Made = {
  /** 12 hex digits of the hash of `of` and `from`. */
  make: string;
  of: Record<string, string>;
  /** The makes it was worked out from. */
  from: Record<string, string>;
  /** Minutes, or 1. */
  files: number;
};
type Parts = { places: Made; movement: Made; paths: Made } & Partial<
  Record<PartName, Made>
>;
export type Head = {
  v: 1;
  seconds: number;
  rate: 10;
  looks: 5;
  rink: {
    id: string;
    version: number;
    /** Feet, as everything here. */
    length: number;
    width: number;
    goals: [XY, XY];
    blue: [number, number];
    /** Nine dots, by x then y. */
    dots: XY[];
    off: { middle: number; ends: number };
  };
  /** Feet and radians. */
  cam: {
    at: [number, number, number];
    yaw: number;
    pitch: number;
    roll: number;
    off: number;
  };
  sides: { a: number | null; b: number | null };
  parts: Parts;
  prior?: Parts;
};
/** The head as a reader gets it: nothing of how a part was made. */
export type SentHead = Omit<Head, "parts" | "prior"> & {
  parts: { places: { files: number } } & Partial<
    Record<PartName, { files: number }>
  >;
};
/**
 * A path in one minute. Places are tenths of a foot: the first whole, then steps.
 * How: s seen, w worked out, f filled in, - no place (steps and off are 0).
 */
export type PathMinute = {
  id: number;
  from: number;
  x: number[];
  y: number[];
  how: string;
  off: number[];
};
/** Tenths of a foot a second, and of that each second. */
export type MoveMinute = {
  id: number;
  from: number;
  speed: (number | null)[];
  speedOff: (number | null)[];
  accel: (number | null)[];
  accelOff: (number | null)[];
};
/** How sure is 0 to 100. First and last are moments of the game. */
export type PathRow = [
  id: number,
  kind: Kind,
  kindSure: number,
  side: Side,
  sideSure: number,
  first: number,
  last: number,
];
export type Clock = {
  /** left: who defends the left net. */
  periods: { from: number; to: number; left: Side }[];
  /** dot: its place in `rink.dots`. */
  stops: {
    from: number;
    to: number;
    dot: number | null;
    why: (typeof WHY)[number] | null;
    sure: number;
  }[];
};
export type PlayKind = keyof typeof PLAYS;
export type Role = (typeof PLAYS)[PlayKind]["who"][number];
export type Value = (typeof PLAYS)[PlayKind]["values"][number];
export type Play = {
  kind: PlayKind;
  from: number;
  to: number;
  side: Side;
  /** The path it judges, or the team. */
  about: number | null;
  who: Partial<Record<Role, number>>;
  /** `_ft` is tenths of a foot, `_s` tenths of a second, yes is 1. */
  values: Partial<Record<Value, number>>;
  seen: number;
};
/** Each has a line in PARTS. */
export type PartName = "places" | "movement" | "paths" | "clock" | "plays";
/** A part's files by minute, one file at 0. Unknown on purpose: ask openRecord. */
export type Loaded = Partial<Record<PartName, Record<number, unknown>>>;

export const RATE = 10;
export const MINUTE = 60 * RATE;
export const headBytes = 16 * 1024;
/** Packed, everything together. */
export const recordBytes = 16 * 1024 ** 2;
const maxParts = 16;
const maxOf = 16; // Versions a make names.
const maxMinutes = 240;
const maxInMinute = 400;
const maxAtOnce = 40;
// Moments, over all paths of a minute.
const maxValues = 30_000;
const maxPaths = 20_000;
const maxPlays = 2_000;
const maxStops = 400;
const maxPeriods = 8;
/** The largest number a path can have. */
export const maxId = 2 ** 31 - 1;

const KINDS = ["skater", "goalie", "official", "other", "unknown"] as const;
const WHY = ["goal", "offside", "icing", "frozen", "period", "other"] as const;
const YES_NO = ["open", "net_side", "attacked"];
/** The names each kind of play may hold, and the role it judges. */
export const PLAYS = {
  entry: {
    about: null,
    who: ["lead", "defender"],
    values: ["attackers", "defenders", "gap_ft", "zone_s"],
  },
  support: {
    about: null,
    who: ["lead", "mate"],
    values: ["apart_ft", "angle", "open"],
  },
  forecheck: {
    about: null,
    who: ["turns", "first", "second", "high"],
    values: ["in_zone", "first_ft", "second_ft", "high_ft"],
  },
  backcheck: {
    about: "back",
    who: ["late", "back"],
    values: ["behind_ft", "net_side", "took_s"],
  },
  change: {
    about: null,
    who: [
      ...(["off1", "off2", "off3", "off4", "off5", "off6"] as const),
      ...(["on1", "on2", "on3", "on4", "on5", "on6"] as const),
    ],
    values: ["off", "on", "cover", "attacked"],
  },
} as const;

type Row = Record<string, unknown>;
const refused = () => new Error("Not a game record");

const row = (v: unknown): v is Row =>
  !!v && typeof v === "object" && !Array.isArray(v);
const number = (v: unknown, low: number, high: number): v is number =>
  typeof v === "number" && v >= low && v <= high;
const int = (v: unknown, low: number, high: number): v is number =>
  number(v, low, high) && Number.isInteger(v);
const list = (v: unknown, most: number): v is unknown[] =>
  Array.isArray(v) && v.length <= most;
const text = (v: unknown, form: RegExp): v is string =>
  typeof v === "string" && form.test(v);
const oneOf = (v: unknown, words: readonly unknown[]) => words.includes(v);
const side = (v: unknown) => oneOf(v, ["a", "b", null]);
const once = (ids: unknown[]) => new Set(ids).size === ids.length;
function fields(v: unknown, ...names: string[]): v is Row {
  return (
    row(v) &&
    Object.keys(v).length === names.length &&
    names.every((name) => Object.hasOwn(v, name))
  );
}

const MAKE = /^[0-9a-f]{12}$/;
const PART = /^[a-z]{1,16}$/;
const WORD = /^[A-Za-z0-9._:+-]{1,64}$/;
const NAME = /^[A-Za-z0-9._-]{1,128}$/;

type AnyHead = Head | SentHead;
const moments = (head: AnyHead) => head.parts.places.files * MINUTE;

function made(v: unknown) {
  return (
    fields(v, "make", "of", "from", "files") &&
    text(v.make, MAKE) &&
    row(v.of) &&
    Object.keys(v.of).length <= maxOf &&
    Object.entries(v.of).every(([k, w]) => text(k, WORD) && text(w, WORD)) &&
    row(v.from) &&
    Object.keys(v.from).length <= maxParts &&
    Object.entries(v.from).every(([k, m]) => text(k, PART) && text(m, MAKE)) &&
    int(v.files, 1, maxMinutes)
  );
}

const filesOf = (name: PartName, seconds: number) =>
  PARTS[name].minutes ? Math.ceil(seconds / 60) : 1;

function parts(v: unknown, seconds: number) {
  if (
    !row(v) ||
    Object.keys(v).length > maxParts ||
    !["places", "movement", "paths"].every((name) => Object.hasOwn(v, name)) ||
    !Object.entries(v).every(([name, one]) => text(name, PART) && made(one))
  )
    return false;
  const all = v as Record<string, Made>;
  return Object.entries(all).every(
    ([name, one]) =>
      // A part of a later version is left alone.
      !isPart(name) ||
      (one.files === filesOf(name, seconds) &&
        Object.entries(one.from).every(
          ([k, make]) => Object.hasOwn(all, k) && all[k]?.make === make,
        )),
  );
}

const point = (v: unknown, length: number, width: number): v is XY =>
  list(v, 2) &&
  v.length === 2 &&
  number(v[0], 0, length) &&
  number(v[1], 0, width);

function rink(v: unknown) {
  if (
    !fields(
      v,
      ...["id", "version", "length", "width"],
      ...["goals", "blue", "dots", "off"],
    ) ||
    !text(v.id, NAME) ||
    !int(v.version, 1, 1_000_000)
  )
    return false;
  const { length, width, goals, blue, dots, off } = v;
  if (!number(length, 170, 215) || !number(width, 75, 105)) return false;
  const on = (p: unknown): p is XY => point(p, length, width);
  return (
    list(goals, 2) &&
    goals.length === 2 &&
    on(goals[0]) &&
    on(goals[1]) &&
    goals[0][0] < goals[1][0] &&
    list(blue, 2) &&
    blue.length === 2 &&
    number(blue[0], 0, length) &&
    number(blue[1], 0, length) &&
    blue[0] < blue[1] &&
    list(dots, 9) &&
    dots.length === 9 &&
    dots.every(on) &&
    dots.every((b, i) => {
      const a = dots[i - 1];
      return !a || a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    }) &&
    fields(off, "middle", "ends") &&
    number(off.middle, 0, 100) &&
    number(off.ends, 0, 100)
  );
}

const cam = (v: unknown) =>
  fields(v, "at", "yaw", "pitch", "roll", "off") &&
  list(v.at, 3) &&
  v.at.length === 3 &&
  v.at.every((n) => number(n, -1000, 1000)) &&
  [v.yaw, v.pitch, v.roll].every((n) => number(n, -6.3, 6.3)) &&
  number(v.off, 0, 100);

function validBase(v: unknown): v is Row & { seconds: number } {
  return (
    row(v) &&
    fields(
      v,
      ...["v", "seconds", "rate", "looks", "rink", "cam", "sides", "parts"],
      ...(Object.hasOwn(v, "prior") ? ["prior"] : []),
    ) &&
    v.v === 1 &&
    v.rate === RATE &&
    v.looks === 5 &&
    number(v.seconds, 0.001, maxMinutes * 60) &&
    rink(v.rink) &&
    cam(v.cam) &&
    fields(v.sides, "a", "b") &&
    [v.sides.a, v.sides.b].every((c) => c === null || int(c, 1, 16))
  );
}

/** A part of a later version is left alone. */
export function validHead(v: unknown): v is Head {
  return (
    validBase(v) &&
    parts(v.parts, v.seconds) &&
    (!Object.hasOwn(v, "prior") || parts(v.prior, v.seconds)) &&
    JSON.stringify(v).length <= headBytes
  );
}

export function sentHead(head: Head): SentHead {
  const { parts, prior: _, ...rest } = head;
  const known = Object.entries(parts).filter(([name]) => isPart(name));
  return {
    ...rest,
    parts: Object.fromEntries(
      known.map(([name, { files }]) => [name, { files }]),
    ) as SentHead["parts"],
  };
}

export function validSentHead(v: unknown): v is SentHead {
  if (!validBase(v) || Object.hasOwn(v, "prior") || !row(v.parts)) return false;
  const { seconds } = v;
  return (
    Object.hasOwn(v.parts, "places") &&
    Object.entries(v.parts).every(
      ([name, one]) =>
        isPart(name) &&
        fields(one, "files") &&
        one.files === filesOf(name, seconds),
    )
  );
}

/** Counts before content: how many paths, how many moments, how many at once. */
function pathsOfMinute(v: unknown, first: string): v is Row[] {
  if (!list(v, maxInMinute)) return false;
  let total = 0;
  const change = new Array<number>(MINUTE + 1).fill(0);
  for (const one of v) {
    if (!row(one) || !int(one.id, 1, maxId) || !int(one.from, 0, MINUTE - 1))
      return false;
    const values = one[first];
    if (!list(values, MINUTE - one.from) || !values.length) return false;
    total += values.length;
    const end = one.from + values.length;
    change[one.from] = (change[one.from] ?? 0) + 1;
    change[end] = (change[end] ?? 0) - 1;
  }
  let here = 0;
  return (
    total <= maxValues &&
    change.every((n) => {
      here += n;
      return here <= maxAtOnce;
    }) &&
    once(v.map((one) => (one as Row).id))
  );
}

const line = (v: unknown, size: number, low: number, high: number) =>
  list(v, size) && v.length === size && v.every((n) => int(n, low, high));

function steps(v: unknown, size: number, feet: number) {
  if (!list(v, size) || v.length !== size) return false;
  let at = 0;
  return v.every((step) => {
    if (!Number.isInteger(step)) return false;
    at += step as number;
    return at >= -500 && at <= (feet + 50) * 10;
  });
}

const places = (v: unknown, head: AnyHead) =>
  pathsOfMinute(v, "x") &&
  v.every((one) => {
    const size = (one.x as unknown[]).length;
    return (
      fields(one, "id", "from", "x", "y", "how", "off") &&
      steps(one.x, size, head.rink.length) &&
      steps(one.y, size, head.rink.width) &&
      typeof one.how === "string" &&
      one.how.length === size &&
      /^[swf-]+$/.test(one.how) &&
      line(one.off, size, 0, 999) &&
      [...one.how].every((how, i) => {
        const [x, y, off] = [one.x, one.y, one.off].map(
          (values) => (values as number[])[i],
        );
        return how === "-" ? !x && !y && off === 0 : off !== 0;
      })
    );
  });

/** A value and how far off it may be are known together or not at all. */
const pair = (
  values: unknown,
  off: unknown,
  size: number,
  low: number,
  high: number,
) =>
  list(values, size) &&
  list(off, size) &&
  values.length === size &&
  off.length === size &&
  values.every((v, i) =>
    v === null ? off[i] === null : int(v, low, high) && int(off[i], 0, 999),
  );

const movement = (v: unknown) =>
  pathsOfMinute(v, "speed") &&
  v.every((one) => {
    const size = (one.speed as unknown[]).length;
    return (
      fields(
        one,
        ...["id", "from", "speed", "speedOff", "accel", "accelOff"],
      ) &&
      pair(one.speed, one.speedOff, size, 0, 400) &&
      pair(one.accel, one.accelOff, size, -600, 600)
    );
  });

/** A reader may be given fewer paths, never other ones. No speed without a place. */
function movementFits(files: Record<number, unknown>, parts: Loaded) {
  return Object.entries(files).every(([n, rows]) => {
    const near = (parts.places?.[Number(n)] ?? []) as PathMinute[];
    const ways = new Map(near.map((way) => [way.id, way]));
    return (rows as MoveMinute[]).every((row) => {
      const way = ways.get(row.id);
      return (
        way?.from === row.from &&
        way.x.length === row.speed.length &&
        row.speed.every(
          (speed, i) =>
            way.how[i] !== "-" || (speed === null && row.accel[i] === null),
        )
      );
    });
  });
}

function paths(v: unknown, head: AnyHead) {
  const last = moments(head) - 1;
  return (
    list(v, maxPaths) &&
    v.every(
      (one) =>
        list(one, 7) &&
        one.length === 7 &&
        int(one[0], 1, maxId) &&
        oneOf(one[1], KINDS) &&
        int(one[2], 0, 100) &&
        side(one[3]) &&
        int(one[4], 0, 100) &&
        int(one[6], 0, last) &&
        int(one[5], 0, one[6]),
    ) &&
    once(v.map((one) => (one as unknown[])[0]))
  );
}

const span = (v: Row, head: AnyHead) =>
  int(v.to, 0, moments(head)) && int(v.from, 0, v.to);

const clock = (v: unknown, head: AnyHead) =>
  fields(v, "periods", "stops") &&
  list(v.periods, maxPeriods) &&
  list(v.stops, maxStops) &&
  v.periods.every(
    (one) =>
      fields(one, "from", "to", "left") && span(one, head) && side(one.left),
  ) &&
  v.stops.every(
    (one) =>
      fields(one, "from", "to", "dot", "why", "sure") &&
      span(one, head) &&
      (one.dot === null || int(one.dot, 0, 8)) &&
      oneOf(one.why, [...WHY, null]) &&
      int(one.sure, 0, 100),
  );

function play(v: unknown, head: AnyHead) {
  if (
    !fields(
      v,
      ...["kind", "from", "to", "side"],
      ...["about", "who", "values", "seen"],
    ) ||
    typeof v.kind !== "string" ||
    !Object.hasOwn(PLAYS, v.kind) ||
    !span(v, head) ||
    !side(v.side) ||
    !row(v.who) ||
    !row(v.values) ||
    !int(v.seen, 0, 100)
  )
    return false;
  const names = PLAYS[v.kind as PlayKind];
  return (
    Object.entries(v.who).every(
      ([k, n]) => oneOf(k, names.who) && int(n, 1, maxId),
    ) &&
    Object.entries(v.values).every(
      ([k, n]) =>
        oneOf(k, names.values) &&
        (YES_NO.includes(k) ? int(n, 0, 1) : int(n, -10_000, 10_000)),
    ) &&
    (names.about === null
      ? v.about === null
      : int(v.about, 1, maxId) &&
        Object.hasOwn(v.who, names.about) &&
        v.who[names.about] === v.about)
  );
}

const plays = (v: unknown, head: AnyHead) =>
  list(v, maxPlays) && v.every((one) => play(one, head));

type Part = {
  /** One file a minute, or one for the game. */
  minutes: boolean;
  good: (v: unknown, head: AnyHead) => boolean;
  /** All its files against the other parts, once each has passed by itself. */
  fits?: (files: Record<number, unknown>, parts: Loaded) => boolean;
};
/** A new part is a name above, a line here and a line in form.py. */
export const PARTS: Record<PartName, Part> = {
  places: { minutes: true, good: places },
  movement: { minutes: true, good: movement, fits: movementFits },
  paths: { minutes: false, good: paths },
  clock: { minutes: false, good: clock },
  plays: { minutes: false, good: plays },
};

export const isPart = (name: unknown): name is PartName =>
  typeof name === "string" && Object.hasOwn(PARTS, name);
/** The most bytes of one file. */
export const partBytes = (name: PartName) =>
  PARTS[name].minutes
    ? { packed: 128 * 1024, unpacked: 512 * 1024 }
    : { packed: 512 * 1024, unpacked: 2 * 1024 ** 2 };

export function validPart(name: PartName, v: unknown, head: AnyHead): boolean {
  return isPart(name) && PARTS[name].good(v, head);
}

/** Every part by itself, then with the others. Throws. */
export function checkParts(parts: Loaded, head: AnyHead): Loaded {
  for (const [name, files] of Object.entries(parts)) {
    const most = isPart(name) ? head.parts[name]?.files : undefined;
    if (!isPart(name) || !most) throw new Error("Not a part of this record");
    for (const [n, value] of Object.entries(files)) {
      if (!/^\d{1,3}$/.test(n) || Number(n) >= most)
        throw new Error("Not a file of a record");
      if (!validPart(name, value, head)) throw refused();
    }
  }
  for (const [name, files] of Object.entries(parts))
    if (PARTS[name as PartName].fits?.(files, parts) === false)
      throw new Error(`The ${name} do not fit the other parts`);
  return parts;
}

function json(data: BufferSource): unknown {
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data),
    );
  } catch {
    throw refused();
  }
}

/** head.json as it lies: its size first. */
export function readHead(data: ArrayBuffer): Head {
  const v = data.byteLength <= headBytes && json(data);
  if (!validHead(v)) throw refused();
  return v;
}

/** One checked file. Unpacking stops at the limit, however much is in it. */
export async function unpackPart(
  name: PartName,
  data: ArrayBuffer,
  head: AnyHead,
): Promise<unknown> {
  if (!isPart(name)) throw refused();
  const { packed, unpacked } = partBytes(name);
  if (data.byteLength < 18 || data.byteLength > packed) throw refused();
  const plain = new Uint8Array(unpacked);
  let size = 0;
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > unpacked) {
        await reader.cancel();
        throw refused();
      }
      plain.set(value, size);
      size += value.length;
    }
  } catch {
    throw refused();
  }
  // Not every runtime says that a file was cut or goes on after its end.
  if (new DataView(data).getUint32(data.byteLength - 4, true) !== size)
    throw refused();
  const v = json(plain.subarray(0, size));
  if (!validPart(name, v, head)) throw refused();
  return v;
}

const folder = (prefix: string) => {
  if (!/^replays\/[\w-]{1,128}\/[\w-]{1,128}\/$/.test(prefix))
    throw new Error("Not a replay's folder");
  return `${prefix}record/`;
};

export const headKey = (prefix: string) => `${folder(prefix)}head.json`;

/** A file's place, from checked words only. `files` is the head's count. */
export function recordKey(
  prefix: string,
  part: PartName,
  make: string,
  n: number,
  files: number,
): string {
  if (
    !isPart(part) ||
    !text(make, MAKE) ||
    !int(files, 1, maxMinutes) ||
    !int(n, 0, (PARTS[part].minutes ? files : 1) - 1)
  )
    throw new Error("Not a file of a record");
  return `${folder(prefix)}${part}-${make}/${n}.gz`;
}

/** Drawings count y from the far boards, the record from the near ones. */
export const drawn = ([x, y]: XY, width: number): XY => [x, width - y];
