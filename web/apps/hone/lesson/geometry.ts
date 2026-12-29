import type {
  Keyframe,
  Point,
  Scene,
  Track,
} from "../../../../src/training/motion";

export type Route = readonly Keyframe[];

export const clamp = (value: number, min = 0, max = 100) =>
  Math.min(max, Math.max(min, value));
export const round = (value: number) => Math.round(value * 1000) / 1000;

function isPoint(track: Track): track is Point {
  return typeof track[0] === "number";
}

function validTrack(track: Track) {
  if (!Array.isArray(track) || !track.length) return false;
  if (isPoint(track)) return track.length === 2 && track.every(Number.isFinite);
  return track.every(
    (frame, index) =>
      Array.isArray(frame) &&
      frame.length === 3 &&
      frame.every(Number.isFinite) &&
      frame[0] >= 0 &&
      frame[0] <= 100 &&
      frame[0] > (track[index - 1]?.[0] ?? -1),
  );
}

// Labels render as React text. Only validated numeric tracks reach SVG
// transforms and polylines, even when a catalog entry is incomplete.
export function validScene(scene: Scene) {
  if (!scene?.tracks || !Object.hasOwn(scene.tracks, scene.focus)) return false;
  const { decision, duration, view, beats, cueAt, markerScale = 1 } = scene;
  return (
    typeof scene.title === "string" &&
    !!scene.title.trim() &&
    typeof scene.role === "string" &&
    !!scene.role.trim() &&
    beats?.length === 3 &&
    beats.every((text) => typeof text === "string" && text.trim().length > 0) &&
    view?.length === 4 &&
    view.every(Number.isFinite) &&
    view[2] > 0 &&
    view[3] > 0 &&
    Number.isFinite(duration) &&
    duration > 0 &&
    Number.isFinite(decision) &&
    decision > 0 &&
    decision < 100 &&
    (!cueAt ||
      (cueAt.every(Number.isFinite) &&
        cueAt[0] > 0 &&
        cueAt[0] <= decision &&
        cueAt[1] > decision &&
        cueAt[1] <= 100)) &&
    Number.isFinite(markerScale) &&
    markerScale > 0 &&
    (!scene.facing ||
      (scene.facing.length > 0 &&
        scene.facing.every((point) => point.every(Number.isFinite)))) &&
    [scene.cones, scene.guideLine, scene.sight].every(
      (points) =>
        !points || points.every((point) => point.every(Number.isFinite)),
    ) &&
    (!scene.targetRing || scene.targetRing.every(Number.isFinite)) &&
    (!scene.bench ||
      (scene.bench.every(Number.isFinite) &&
        scene.bench[1] > scene.bench[0])) &&
    (!scene.calls ||
      scene.calls.every(
        (call) =>
          typeof call.text === "string" &&
          typeof call.corner === "string" &&
          Number.isFinite(call.from) &&
          Number.isFinite(call.to),
      )) &&
    Object.entries(scene.tracks).every(
      ([id, track]) =>
        (id === "p" || /^-?[A-Z0-9]{1,2}$/.test(id)) && validTrack(track),
    )
  );
}

function course(track: Track): Route {
  return isPoint(track) ? [[0, ...track]] : track;
}

/** Interpolate only between authored frames. In particular, never offset a
 * puck to avoid a label or smooth its crossing of the blue line. */
export function at(frames: Route, time: number): Point {
  let last = frames[0];
  if (!last) throw new RangeError("Missing rink position.");
  if (time <= last[0]) return [last[1], last[2]];
  for (const frame of frames) {
    if (time <= frame[0]) {
      const [start, x, y] = last;
      const part = (time - start) / (frame[0] - start);
      return [x + (frame[1] - x) * part, y + (frame[2] - y) * part];
    }
    last = frame;
  }
  return [last[1], last[2]];
}

export function trace(frames: Route, from: number, to: number, width: number) {
  if (frames.length < 2 || from >= to) return;
  const [x, y] = at(frames, from);
  const points: Point[] = [[x, y]];
  for (const [time, a, b] of frames) {
    if (time >= to) break;
    if (time > from) points.push([a, b]);
  }
  points.push(at(frames, to));
  if (!points.some(([a, b]) => Math.hypot(a - x, b - y) > width)) return;
  return points.map(([a, b]) => `${round(a)},${round(b)}`).join(" ");
}

type Actor = { id: string; frames: Route };

/** The one who learns, and so the one the reader is. A drill about the puck is
 * its first skater's. */
export function leadOf({ focus, tracks }: Pick<Scene, "focus" | "tracks">) {
  if (focus !== "p") return focus;
  return tracks.A
    ? "A"
    : Object.keys(tracks).find((id) => id !== "p" && !id.startsWith("-"));
}
/** That sweater is the largest on the ice. */
export const sizeOf = (scene: Scene, id: string) =>
  id === leadOf(scene) ? 1.25 : 0.92;

/** A skater who stays in one spot still has this much ice around them, in feet. */
const LEAST = 44;

/** Feet on a 200 by 85 rink. The same 5:3 crop stays fixed for the whole
 * sequence, leaving a marker's width of space around every moving point. With
 * `near` it is the smallest one that holds these plays, wherever they stand. */
function bounds(scene: Scene, actors: Actor[], near?: readonly Scene[]) {
  const [x, y, w, h] = scene.view;
  const aspect = 5 / 3;
  const points = [
    ...actors.flatMap(({ frames }) =>
      frames.map(([, a, b]) => [a, b] as const),
    ),
    ...[scene, ...(near ?? [])].flatMap(({ cones, targetRing }) => [
      ...(cones ?? []),
      ...(targetRing ? [targetRing] : []),
    ]),
    ...(near ?? []).flatMap(({ tracks }) =>
      Object.values(tracks).flatMap((track) =>
        course(track).map(([, a, b]) => [a, b] as const),
      ),
    ),
  ];
  // Room for the largest sweater on either side, in the 500 of the drawing.
  const room = Math.max(34, 33 * (scene.markerScale ?? 1));
  const xs = points.map(([a]) => a);
  const ys = points.map(([, b]) => b);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const width = Math.max(
    ...(near ? [LEAST] : [w, h * aspect]),
    (right - left) / (1 - room / 250),
    (aspect * (bottom - top)) / (1 - room / 150),
  );
  const height = width / aspect;
  const margin = (width * room) / 500;
  const [midX, midY] = near
    ? [(left + right) / 2, (top + bottom) / 2]
    : [x + w / 2, y + h / 2];
  return {
    x: round(clamp(midX - width / 2, right + margin - width, left - margin)),
    y: round(clamp(midY - height / 2, bottom + margin - height, top - margin)),
    width: round(width),
    height: round(height),
    unit: round(width) / 500,
  };
}

// Stable for a whole play, measured in sweater units. Prefer a short leader.
const offsets: Point[] = [
  [0, 0],
  ...[24, 32, 40].flatMap((step) => {
    const diagonal = Math.round(step * 0.78);
    return [
      [0, -step],
      [0, step],
      [-step - 3, 0],
      [step + 3, 0],
      [-diagonal, -diagonal],
      [diagonal, -diagonal],
      [-diagonal, diagonal],
      [diagonal, diagonal],
    ] as Point[];
  }),
];

/** Numbers stay upright and never swap sides while a player moves. Compare
 * the sweater with the puck and earlier jerseys throughout the same move.
 * Only the drawing moves. The dot and leader keep the exact skate position. */
function labels(scene: Scene, actors: Actor[], box: ReturnType<typeof bounds>) {
  const result = new Map<string, Point>();
  const scale = scene.markerScale ?? 1;
  const unit = box.unit * scale;
  const project = ([x, y]: Point): Point => [
    (x - box.x) / unit,
    (y - box.y) / unit,
  ];
  const puckRadius = (scene.focus === "p" ? 11 : 9) / scale;
  const cones = scene.cones?.map(project) ?? [];
  const samples = actors.map(({ id, frames }) => ({
    id,
    points: Array.from({ length: 201 }, (_, i) => project(at(frames, i / 2))),
  }));
  const puck = samples.find(({ id }) => id === "p")?.points;
  const skaters = samples
    .filter(({ id }) => id !== "p")
    .sort(
      (a, b) => Number(b.id === scene.focus) - Number(a.id === scene.focus),
    );
  for (const [index, { id, points }] of skaters.entries()) {
    const size = sizeOf(scene, id);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const left = Math.min(...xs) - 26 * size;
    const right = 500 / scale - Math.max(...xs) - 26 * size;
    const top = Math.min(...ys) - 21 * size;
    const bottom =
      300 / scale - Math.max(...ys) - (id === "G" ? 25 : 20) * size;
    const obstacles: [number, number, number, number][] = [];
    const earlier = skaters.slice(0, index);
    for (const [i, [x, y]] of points.entries()) {
      const add = ([a, b]: Point, w: number, h: number) => {
        if (Math.abs(x - a) < w + 50 && Math.abs(y - b) < h + 50)
          obstacles.push([a - x, b - y, w, h]);
      };
      const disk = puck?.[i];
      if (disk) add(disk, 14 * size + puckRadius, 10 * size + puckRadius);
      for (const cone of cones) add(cone, 8 + 14 * size, 6 + 12 * size);
      for (const other of earlier) {
        const point = other.points[i];
        if (!point) continue;
        const [dx, dy] = result.get(other.id) ?? [0, 0];
        const both = (size + sizeOf(scene, other.id)) / 2;
        add([point[0] + dx, point[1] + dy], 38 * both, 32 * both);
      }
    }
    let best = -Infinity;
    for (const [dx, dy] of offsets) {
      const margin = Math.min(left + dx, right - dx, top + dy, bottom - dy);
      if (margin < 0 && (dx || dy)) continue;
      let gap = 4;
      for (const [a, b, w, h] of obstacles) {
        gap = Math.min(
          gap,
          Math.max(Math.abs(dx - a) - w, Math.abs(dy - b) - h),
        );
      }
      if (!dx && !dy && gap >= 0) break;
      // Distance is secondary to keeping every digit clear.
      const score = gap - Math.hypot(dx, dy) / 15;
      if (score > best) {
        if (dx || dy) result.set(id, [dx, dy]);
        best = score;
      }
      if (gap === 4) break;
    }
  }
  return result;
}

export type Area = { x: number; y: number; w: number; h: number };
const PLATE = 28;
const plateOf = (text: string) => 20 + text.length * 9;
/** From the side a plate stands on, so a longer number never moves it. */
export function plate(
  place: { x: number; y: number; from: "left" | "middle" | "right" },
  text: string,
) {
  const width = plateOf(text);
  const back = { left: 0, middle: width / 2, right: width }[place.from];
  return { x: place.x - back, y: place.y, width, height: PLATE };
}

/** A call stands where its words lie on nobody and on no way, through the
 * whole play: in the corner it was given if that is free. */
function plates(
  scene: Scene,
  actors: Actor[],
  box: ReturnType<typeof bounds>,
  places: Map<string, Point>,
) {
  const scale = scene.markerScale ?? 1;
  const taken = actors.flatMap(({ id, frames }) => {
    const size = scale * (id === "p" ? 1 : sizeOf(scene, id));
    const [dx, dy] = places.get(id) ?? [0, 0];
    return Array.from({ length: 101 }, (_, time): Area & { time: number } => {
      const [x, y] = at(frames, time);
      return {
        time,
        x: (x - box.x) / box.unit + dx * scale,
        y: (y - box.y) / box.unit + dy * scale,
        w: id === "p" ? 9 : 27 * size,
        h: id === "p" ? 9 : 24 * size,
      };
    });
  });
  for (const [x, y] of scene.cones ?? [])
    taken.push({
      time: -1,
      x: (x - box.x) / box.unit,
      y: (y - box.y) / box.unit,
      w: 9,
      h: 9,
    });
  return (scene.calls ?? []).map((call) => {
    const spots = [10, 263, 48, 225, 86, 187, 136].flatMap((y) =>
      (["left", "right", "middle"] as const).map((from) => ({
        x: { left: 9, middle: 250, right: 491 }[from],
        y,
        from,
      })),
    );
    const own = spots.findIndex(
      ({ y, from }) =>
        y === (call.corner.startsWith("top") ? 10 : 263) &&
        call.corner.endsWith(from),
    );
    let best = spots[Math.max(0, own)];
    let least = Infinity;
    for (const [i, spot] of spots.entries()) {
      const area = plate(spot, `${call.text}00`);
      const [cx, cy] = [area.x + area.width / 2, area.y + PLATE / 2];
      const cost =
        (i === own ? 0 : 1 + i / 10) +
        taken.reduce(
          (sum, { x, y, w, h, time }) =>
            Math.abs(cx - x) < area.width / 2 + w && Math.abs(cy - y) < 14 + h
              ? sum + (time >= call.from && time <= call.to ? 12 : 3)
              : sum,
          0,
        );
      if (cost < least) {
        least = cost;
        best = spot;
      }
    }
    return { ...call, place: best ?? { x: 9, y: 10, from: "left" as const } };
  });
}

export function layout(scene: Scene, numbered = true, near?: readonly Scene[]) {
  const actors = Object.entries(scene.tracks).map(([id, track]) => ({
    id,
    frames: course(track),
  }));
  const box = bounds(scene, actors, near);
  const places = numbered
    ? labels(scene, actors, box)
    : new Map<string, Point>();
  const facing = scene.facing?.map<Keyframe>(([time, degrees]) => [
    time,
    degrees,
    0,
  ]);
  const skaters = actors
    .filter(({ id }) => id !== "p")
    .sort(
      (a, b) => Number(a.id === scene.focus) - Number(b.id === scene.focus),
    );
  return {
    actors,
    skaters,
    box,
    places,
    calls: numbered ? plates(scene, actors, box, places) : [],
    facing,
    puck: actors.find(({ id }) => id === "p")?.frames,
  };
}
