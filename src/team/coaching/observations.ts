import { sha256Hex } from "../../sha256";
import { onSheet } from "./replay-motion";
import { validColor } from "./replay-print";

const positions = [
  "wall",
  "slot",
  "race",
  "wide",
  "layers",
  "close",
  "trailer",
  "outlet",
] as const;
export type Position = (typeof positions)[number];
export type Scene = Position | "inside" | "draw";
export type TeamObservation = { kind: Scene; at: number; read: string };
type Point = [number, number];

// A position is a measured relationship, never a possession or an outcome.
// The second path has no identifying fields and both end on the same tick.
export type PositionObservation = {
  kind: Position;
  number: number;
  color: number;
  at: number;
  line: Point[];
  peer: Point[];
};
export type ShiftObservation = PositionObservation & {
  end: number;
  shift: number;
};
export type Observations = {
  team: TeamObservation[];
  positions: PositionObservation[];
};

export function observationSource(prefix: string, inventory: string) {
  return sha256Hex(
    new TextEncoder().encode(JSON.stringify([prefix, inventory])),
  );
}

function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function line(points: unknown): points is Point[] {
  if (!Array.isArray(points) || points.length < 7 || points.length > 21)
    return false;
  let last: Point | undefined;
  for (const p of points) {
    if (
      !Array.isArray(p) ||
      p.length !== 2 ||
      !p.every(Number.isSafeInteger) ||
      !onSheet(p[0], p[1]) ||
      (last && Math.hypot(p[0] - last[0], p[1] - last[1]) >= 70)
    )
      return false;
    last = [p[0], p[1]];
  }
  return true;
}
export const positionEnd = (p: PositionObservation) =>
  (Math.round(p.at * 5) + p.line.length - 1) / 5;

// Stored paths use the calibrated rink coordinates in tenths of a foot.
// Check both skaters throughout. One still frame, a tracker jump or two
// paths travelling opposite ways cannot establish a skating example.
function relation(kind: Position, [x, y]: Point, [a, b]: Point) {
  const dx = Math.abs(x - a),
    dy = Math.abs(y - b);
  const gap = Math.hypot(dx, dy);
  if (gap < 28) return false;
  const across = Math.abs(y),
    along = Math.abs(x);
  switch (kind) {
    case "close":
      return gap < 105;
    case "wall":
      return across > 292 && Math.abs(b) > 239 && gap <= 115;
    case "slot":
      return (
        along >= 690 &&
        along <= 887 &&
        across < 140 &&
        gap <= 137 &&
        Math.abs(a) >= 627 &&
        Math.abs(a) <= 932
      );
    case "layers":
      return (
        along >= 255 &&
        along <= 465 &&
        x * a > 0 &&
        Math.abs(a) >= 700 &&
        Math.abs(a) <= 937 &&
        Math.abs(b) <= 185
      );
    case "outlet":
      return (
        across <= 190 &&
        Math.abs(b) >= 292 &&
        dx >= 85 &&
        dx <= 310 &&
        dy >= 115 &&
        dy <= 320 &&
        gap >= 160 &&
        gap <= 380
      );
    case "wide":
      return (
        across >= 170 &&
        dy >= 300 &&
        dx <= 300 &&
        along <= 490 &&
        Math.abs(a) <= 540
      );
    case "race":
      return gap <= 123 && dx < 110 && along < 585;
    case "trailer":
      return along < 390 && dx >= 175 && dx < 425 && dy < 265;
  }
}

function extent(path: Point[]) {
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  return Math.hypot(span(path.map(([x]) => x)), span(path.map(([, y]) => y)));
}

function consistent({ kind, line, peer }: PositionObservation) {
  if (Math.max(extent(line), extent(peer)) < 65) return false;
  for (const [i, point] of line.entries()) {
    const other = peer[i];
    if (!other || !relation(kind, point, other)) return false;
  }
  if (kind !== "wide" && kind !== "race" && kind !== "trailer") return true;
  const first = line[0],
    last = line.at(-1);
  const from = peer[0],
    to = peer.at(-1);
  if (!first || !last || !from || !to) return false;
  const dx = last[0] - first[0],
    other = to[0] - from[0];
  return (
    Math.abs(dx) >= 130 &&
    Math.abs(other) >= 130 &&
    dx * other > 0 &&
    (kind !== "trailer" || (from[0] - first[0]) * dx > 0)
  );
}

function validPosition(p: unknown): p is PositionObservation {
  return (
    record(p) &&
    Object.keys(p).length === 6 &&
    positions.some((k) => k === p.kind) &&
    typeof p.number === "number" &&
    Number.isSafeInteger(p.number) &&
    p.number >= 0 &&
    p.number <= 99 &&
    validColor(p.color) &&
    typeof p.at === "number" &&
    Number.isSafeInteger(p.at * 5) &&
    p.at >= 0 &&
    line(p.line) &&
    line(p.peer) &&
    p.line.length === p.peer.length
  );
}

export function parseObservations(
  raw: unknown,
  source: string,
  seconds: number,
): Observations | undefined {
  if (
    !record(raw) ||
    Object.keys(raw).length !== 4 ||
    raw.version !== 1 ||
    raw.source !== source ||
    !Array.isArray(raw.team) ||
    !Array.isArray(raw.positions) ||
    raw.team.length > 192 ||
    raw.positions.length > 256
  )
    return;
  const team: TeamObservation[] = [];
  const skaters: PositionObservation[] = [];
  const byShirt = new Map<number, number>();
  for (const entry of raw.team) {
    if (!record(entry) || Object.keys(entry).length !== 3) return;
    const { kind, at, read } = entry;
    const topic =
      kind === "draw" || kind === "inside"
        ? kind
        : positions.find((k) => k === kind);
    // Editorial, anonymous descriptions only. Never render provider output,
    // jersey numbers, links, markup or mentions from a review file.
    if (
      !topic ||
      typeof at !== "number" ||
      !Number.isFinite(at) ||
      at < 0 ||
      at >= seconds ||
      at <= (team.at(-1)?.at ?? -1) ||
      typeof read !== "string" ||
      !/^[A-Z][a-zA-Z ,’'–-]{8,158}\.$/.test(read)
    )
      return;
    team.push({ kind: topic, at, read });
  }
  for (const p of raw.positions) {
    if (!validPosition(p) || !consistent(p)) return;
    const key = p.color * 100 + p.number;
    const until = positionEnd(p);
    if (p.at <= (byShirt.get(key) ?? -1) || until >= seconds) return;
    byShirt.set(key, until);
    skaters.push(p);
  }
  if (team.length || skaters.length) return { team, positions: skaters };
}
