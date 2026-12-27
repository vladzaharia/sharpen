// A record in, people out: each of them one unbroken way over the ice, however
// many paths the film gave him, and with a usual stance where nobody saw him.
import { openTrack, type RawTrack, type Track } from "../../src";
import stands from "drawn:usual";
import { openDrawn } from "./drawn";
import { film, has, HERE, record } from "./files";
import { type FilmCamera, type Lens, lens } from "./lens";
import { SCENE } from "./scene";

type Row = ArrayLike<number>;
type Sure = string | number[] | null;
type Part = { from: number; xyz: (number[] | null)[]; how: (string | null)[]; sure: Sure[]; facing?: (number | null)[] };
type Shift = {
  id: string; side: "a" | "b" | null; kind: string; number: string | null; on: number; off: number;
  paths: string[]; parts?: [string, number, number][]; x: (number | null)[]; y: (number | null)[];
};
type Things = Record<string, Part & { stick?: Omit<Part, "from"> }>;
export type Raw = {
  rate: number; seconds: number; film?: { file?: string; start?: number };
  teams: Record<"a" | "b", { name: string; color: string }>;
  shifts: Shift[];
  puck?: ({ x: number; y: number; how: string; sure?: number } | null)[];
  body?: { rate?: number; camera?: FilmCamera; things: Things };
};
/** Bodies in space: looks a second, and feet in one of its units. */
type Bodies = { things: Things; pace: number; unit: number };

export type Person = {
  id: string;
  side: "a" | "b" | null;
  kind: "skater" | "goalie" | "official";
  number: string | null;
  from: number;
  to: number;
  /** Share of the moments in which the film saw the body. */
  seen: number;
  /** Feet on the rink, roughly: for cameras and lists. */
  place(t: number): [number, number] | null;
  track(): Track | null;
  raw(): RawTrack;
};
export type Game = {
  name: string;
  title: string;
  seconds: number;
  /** Where a good moment begins. */
  begin: number;
  teams: Raw["teams"];
  people: Person[];
  film: { src: string; start: number; wide: number; high: number } | null;
  lens: Lens | null;
  /** Seconds by which the film's pictures are earlier than the record says; measured on 24 moments each. */
  early: number;
  puck(t: number): { x: number; y: number; sure: boolean } | null;
  /** Where the play is, calmly. Feet. */
  play(t: number): [number, number];
};

export const TITLES: Record<string, string> = { minute: "Minute", scrimmage: "Scrimmage", five: "Five minutes", drawn: "Drawn minute" };
const n0 = (row: Row, i: number) => row[i] as number;
/** The way the chest looks: square to hips and shoulders, from the right one to the left one. */
const turnOf = (row: Row) => Math.atan2(-(n0(row, 9) - n0(row, 6) + n0(row, 33) - n0(row, 30)), n0(row, 10) - n0(row, 7) + n0(row, 34) - n0(row, 31));
const middle = (row: Row): [number, number] => [(n0(row, 6) + n0(row, 9)) / 2, (n0(row, 7) + n0(row, 10)) / 2];
/** Turns points around the upright axis. */
const turned = (points: Row, a: number) => {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return Array.from(points, (v, i) => {
    const k = i % 3;
    if (k === 2) return v;
    const [x, y] = [n0(points, i - k), n0(points, i - k + 1)];
    return k === 0 ? x * c - y * s : x * s + y * c;
  });
};
const moved = (points: Row, [x, y]: [number, number]) => Array.from(points, (v, i) => v + ([x, y, 0][i % 3] as number));
/** Points as seen from a body's own hips, looking along x; and back onto the ice. */
const own = (body: Row, points: Row) => {
  const [x, y] = middle(body);
  return turned(moved(points, [-x, -y]), -turnOf(body));
};
const onto = (points: Row, at: [number, number], a: number) => moved(turned(points, a), at);
const mix = (a: Row, b: Row, t: number) => Array.from(a, (v, i) => v + (n0(b, i) - v) * t);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** The same angle as b, as near a as can be. */
const near = (a: number, b: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** How a skater usually stands, from the drawn minute: body and stick, looking along x. */
const usual = { body: own(stands.body, stands.body), stick: own(stands.body, stands.stick) };

const between = (list: (number | null)[], at: number) => {
  const i = Math.max(0, Math.min(list.length - 1, at));
  const [a, b] = [list[Math.floor(i)] ?? null, list[Math.ceil(i)] ?? null];
  return a === null || b === null ? (a ?? b) : a + (b - a) * (i - Math.floor(i));
};

type Look = { row: number[]; how: string; sure: number[]; stick: number[] | null; stickHow: string; stickSure: number[]; faces: number | null };
type Find = (k: number) => Look | null;

/** For every i the last known one before it and the next one after it. */
function neighbours(known: boolean[]) {
  const n = known.length;
  const [before, after] = [new Array<number | null>(n).fill(null), new Array<number | null>(n).fill(null)];
  for (let i = 1; i < n; i++) before[i] = known[i - 1] ? i - 1 : (before[i - 1] as number | null);
  for (let i = n - 2; i >= 0; i--) after[i] = known[i + 1] ? i + 1 : (after[i + 1] as number | null);
  return (i: number) => {
    const [a, b] = [before[i] as number | null, after[i] as number | null];
    return {
      a, b,
      /** How far from the one to the other. */
      u: a !== null && b !== null ? (i - a) / (b - a) : a === null ? 1 : 0,
      far: Math.min(a === null ? 999 : i - a, b === null ? 999 : b - i),
    };
  };
}

/** One shift's looks, holes filled: between two looks he turns from one stance into the other on his way. */
function whole(shift: Shift, rate: number, pace: number, look: Find): { raw: RawTrack; seen: number } {
  const [first, last] = [Math.ceil((shift.on / rate) * pace), Math.floor((shift.off / rate) * pace)];
  const n = Math.max(1, last - first + 1);
  const looks = Array.from({ length: n }, (_, i) => look(first + i));
  const spot = (i: number): [number, number] | null => {
    const at = ((first + Math.min(n - 1, Math.max(0, i))) / pace) * rate - shift.on;
    const [x, y] = [between(shift.x, at), between(shift.y, at)];
    return x === null || y === null ? null : [x, y];
  };
  const beside = neighbours(looks.map((one) => !!one));
  const step = Math.round(0.4 * pace);
  const [xyz, how, sure]: [number[][], string[], number[][]] = [[], [], []];
  let faced: number | null = null;
  for (const [i, one] of looks.entries()) {
    if (one) {
      xyz.push(one.row);
      how.push(one.how);
      sure.push(one.sure);
      faced = turnOf(one.row);
      continue;
    }
    const { a, b, u, far } = beside(i);
    const [was, comes] = [a === null ? null : (looks[a] as Look), b === null ? null : (looks[b] as Look)];
    // The way on the ice, moved so that it meets the body at both ends.
    const off = (body: Look | null, k: number | null): [number, number] => {
      const [on, at] = [k === null ? null : spot(k), body && middle(body.row)];
      return on && at ? [at[0] - on[0], at[1] - on[1]] : [0, 0];
    };
    const [p, q] = [off(was, a), off(comes, b)];
    const here = spot(i);
    const known = (was ?? comes)?.row;
    const at: [number, number] = here
      ? [here[0] + p[0] + (q[0] - p[0]) * u, here[1] + p[1] + (q[1] - p[1]) * u]
      : was && comes
        ? (mix(middle(was.row), middle(comes.row), u) as [number, number])
        : known ? middle(known) : [100, 42.5];
    // Where he looks: from the one to the other, and along his way when it takes long.
    const [ahead, behind] = [spot(i + step), spot(i - step)];
    const go = ahead && behind ? [ahead[0] - behind[0], ahead[1] - behind[1]] as const : ([0, 0] as const);
    const along = Math.hypot(...go) > 2.4 ? Math.atan2(go[1], go[0]) : null;
    let turn: number = known ? turnOf(known) : (along ?? faced ?? 0);
    if (was && comes) turn += (near(turn, turnOf(comes.row)) - turn) * u;
    if (along !== null) turn += (near(turn, along) - turn) * clamp(far / pace - 0.6);
    turn = faced === null ? turn : faced + (near(faced, turn) - faced) * Math.min(1, 3 / pace);
    faced = turn;
    const stood = mix(was ? own(was.row, was.row) : usual.body, comes ? own(comes.row, comes.row) : usual.body, u);
    xyz.push(onto(mix(stood, usual.body, clamp((far / pace - 0.4) / 1.2)), at, turn));
    how.push("f".repeat(14));
    sure.push(new Array(14).fill(0.5));
  }
  // The stick, wherever it was not found: as it was held before and after, else as one holds it.
  const stick = { xyz: [] as number[][], how: [] as string[], sure: [] as number[][] };
  const holding = neighbours(looks.map((one) => !!one?.stick));
  const held = (k: number | null) => (k === null ? null : own(xyz[k] as Row, (looks[k] as Look).stick as Row));
  for (const [i, one] of looks.entries()) {
    if (one?.stick) {
      stick.xyz.push(one.stick);
      stick.how.push(one.stickHow);
      stick.sure.push(one.stickSure);
      continue;
    }
    const { a, b, u, far } = holding(i);
    const [was, comes] = [held(a), held(b)];
    const so = mix(was ?? comes ?? usual.stick, comes ?? was ?? usual.stick, u);
    const body = xyz[i] as Row;
    stick.xyz.push(onto(mix(so, usual.stick, clamp((far / pace - 0.8) / 1.6)), middle(body), turnOf(body)));
    stick.how.push("fff");
    stick.sure.push([0.5, 0.5, 0.5]);
  }
  // Where the head points, for records that know it.
  const head = looks.some((one) => typeof one?.faces === "number")
    ? looks.map((one, i) => [one?.faces ?? (turnOf(xyz[i] as Row) * 180) / Math.PI, -8])
    : undefined;
  return { raw: { rate: pace, from: first, xyz, how, sure, stick, head }, seen: looks.filter(Boolean).length / n };
}

const digits = (one: Sure | undefined) => (typeof one === "string" ? Array.from(one, (d) => (Number(d) + 0.5) / 10) : (one ?? []));
/** The looks at one shift, from whichever of its paths had a body at that moment. */
function finder(shift: Shift, rate: number, { things, pace, unit }: Bodies): Find {
  const parts = shift.parts ?? shift.paths.map((id) => [id, 0, Number.POSITIVE_INFINITY] as [string, number, number]);
  return (k) => {
    const tick = (k / pace) * rate;
    for (const [id, first, last] of parts) {
      const thing = things[id];
      if (!thing || tick < first - 0.5 || tick > last + 0.5) continue;
      const i = k - thing.from;
      const row = thing.xyz[i];
      if (!row) continue;
      const stick = thing.stick?.xyz[i];
      return {
        row: row.map((v) => v * unit), how: thing.how[i] ?? "f".repeat(14), sure: digits(thing.sure[i]),
        stick: stick ? stick.map((v) => v * unit) : null, stickHow: thing.stick?.how[i] ?? "fff", stickSure: digits(thing.stick?.sure[i]),
        faces: thing.facing?.[i] ?? null,
      };
    }
    return null;
  };
}

/** Opened when somebody first asks: a long record has many people. */
const lazy = (raw: () => RawTrack) => {
  let track: Track | null | undefined;
  return () => (track === undefined ? (track = openTrack(raw())) : track);
};
const placed = (one: { x: (number | null)[]; y: (number | null)[] }, on: number, rate: number) => (t: number): [number, number] | null => {
  const at = t * rate - on;
  if (at < 0 || at > one.x.length - 1) return null;
  const [x, y] = [between(one.x, at), between(one.y, at)];
  return x === null || y === null ? null : [x, y];
};

function person(shift: Shift, rate: number, bodies: Bodies): Person {
  let made: ReturnType<typeof whole> | null = null;
  const build = () => (made ??= whole(shift, rate, bodies.pace, finder(shift, rate, bodies)));
  return {
    id: shift.id, side: shift.side ?? null, kind: shift.kind === "goalie" ? "goalie" : "skater", number: shift.number,
    from: shift.on / rate, to: shift.off / rate,
    get seen() {
      return build().seen;
    },
    place: placed(shift, shift.on, rate), raw: () => build().raw, track: lazy(() => build().raw),
  };
}

/** Where the play is: the puck, or the middle of everybody, over a few seconds. */
function playing(people: Person[], puck: Game["puck"]): Game["play"] {
  const spot = (t: number): [number, number] | null => {
    let [x, y, n] = [0, 0, 0];
    for (const one of people) {
      if (one.kind === "goalie" || t < one.from || t > one.to) continue;
      const at = one.place(t);
      if (!at) continue;
      x += at[0];
      y += at[1];
      n++;
    }
    const black = puck(t);
    if (!n) return black ? [black.x, black.y] : null;
    return black ? [(x / n) * 0.45 + black.x * 0.55, (y / n) * 0.45 + black.y * 0.55] : [x / n, y / n];
  };
  const kept = new Map<number, [number, number] | null>();
  return (t) => {
    let [x, y, w] = [0, 0, 0];
    for (let d = -8; d <= 8; d++) {
      const k = Math.round(t * 4) + d;
      if (!kept.has(k)) kept.set(k, spot(k / 4));
      const at = kept.get(k);
      const weight = Math.max(0, 1 - Math.abs(k / 4 - t) / 2);
      if (!at || !weight) continue;
      x += at[0] * weight;
      y += at[1] * weight;
      w += weight;
    }
    return w ? [x / w, y / w] : [100, 42.5];
  };
}

function pucks(list: Raw["puck"], rate: number, later: number): Game["puck"] {
  if (!list?.length) return () => null;
  return (t) => {
    const at = (t + later) * rate;
    if (at < 0 || at > list.length - 1) return null;
    let [a, b] = [Math.floor(at), Math.ceil(at)];
    for (let i = 0; i < 4 && !list[a]; i++) a--;
    for (let i = 0; i < 4 && !list[b]; i++) b++;
    const [p, q] = [list[a], list[b]];
    if (!p || !q) return null;
    const u = b > a ? (at - a) / (b - a) : 0;
    return { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u, sure: (p.sure ?? 1) > 0.45 };
  };
}

async function drawnGame(): Promise<Game> {
  const { minute, track } = await openDrawn();
  const { things, teams, seconds, rate } = minute;
  const black = things.find((one) => one.kind === "puck");
  const where = black && placed(black, black.from, rate);
  const puck: Game["puck"] = (t) => {
    const at = where?.(t);
    return at ? { x: at[0], y: at[1], sure: true } : null;
  };
  const people = things.filter((one) => one.kind !== "puck").map((one): Person => ({
    id: one.id, side: one.team === "a" || one.team === "b" ? one.team : null,
    kind: one.kind === "goalie" ? "goalie" : one.kind === "official" ? "official" : "skater",
    number: one.number || null, from: one.from / rate, to: (one.from + one.x.length - 1) / rate, seen: 1,
    place: placed(one, one.from, rate), raw: () => track(one.id), track: lazy(() => track(one.id)),
  }));
  return { name: "drawn", title: TITLES.drawn as string, seconds, begin: 0, teams, people, film: null, lens: null, early: 0, puck, play: playing(people, puck) };
}

/** Somebody who is there: on a side, or seen and moving. What the film took for a goalie was none. */
function real(one: Person) {
  if (one.kind === "goalie" || one.to - one.from < 1) return false;
  if (one.side) return true;
  const spots = [0, 0.2, 0.4, 0.6, 0.8, 1].flatMap((u) => one.place(one.from + (one.to - one.from) * u)?.[0] ?? []);
  return one.to - one.from > 4 && Math.max(...spots) - Math.min(...spots) > 12 && one.seen > 0.4;
}

const kept = new Map<string, Promise<unknown>>();
const once = <T>(src: string) => {
  const has = (kept.get(src) as Promise<T> | undefined) ?? record<T>(src);
  kept.set(src, has);
  has.catch(() => kept.delete(src));
  return has;
};
const data = (name: string) => once<Raw>(film(`view/data/${name}.js`));

export async function openGame(name: string, given?: Raw): Promise<Game> {
  if (name === "drawn") return drawnGame();
  const all = given ?? (await data(name));
  // Bodies laid on the film once more lie beside the page; without them, those of the record.
  const camera = all.body?.camera;
  // The Replay page has already turned its own record's tenths into feet.
  const unit = Object.values(all.body?.things ?? {}).some((one) => "xy" in one) ? 1 : 0.1;
  const fitted = has(`film/${name}-body`) ? await once<{ rate: number; things: Things }>(`${HERE}film/${name}-body.js`) : null;
  const bodies: Bodies = fitted ? { things: fitted.things, pace: fitted.rate, unit: 1 } : { things: all.body?.things as Things, pace: all.body?.rate ?? 5, unit };
  const people = all.shifts.map((shift) => person(shift, all.rate, bodies)).filter(real);
  let puck = pucks(all.puck, all.rate, 0);
  // The puck was looked for in another record of the same game.
  const other = SCENE?.puckFrom[name];
  if (other) puck = await data(other[0]).then((one) => pucks(one.puck, one.rate, other[1]), () => puck);
  return {
    name, title: TITLES[name] ?? name, seconds: all.seconds, begin: SCENE?.begin[name] ?? 0, teams: SCENE?.teams ?? all.teams, people, puck, play: playing(people, puck),
    film: all.film?.file ? { src: film(all.film.file), start: all.film.start ?? 0, wide: 3840, high: 1920 } : null,
    lens: camera ?? SCENE ? lens((camera ?? SCENE?.camera) as FilmCamera) : null,
    early: camera ? 0.02 : 0,
  };
}

/** The one who was seen best in the stretch the film names. */
export async function filmSkater(): Promise<RawTrack> {
  if (!SCENE) throw new Error("no film");
  const { record, from, to } = SCENE.best;
  const { people } = await openGame(record);
  const seen = (list: (string | null)[] | undefined, i: number) => (list?.[i] ?? "").split("s").length - 1;
  let best: { score: number; raw: RawTrack } | null = null;
  for (const one of people) {
    if (one.from > from || one.to < to) continue;
    const raw = one.raw();
    let score = 0;
    for (let k = Math.round(from * 5); k <= to * 5; k++) score += seen(raw.how, k - raw.from) + 4 * seen(raw.stick?.how, k - raw.from);
    if (score > (best?.score ?? 0)) best = { score, raw };
  }
  if (!best) throw new Error("no skater");
  return best.raw;
}
