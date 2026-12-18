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

/** Feet on a 200 by 85 rink. The same 5:3 crop stays fixed for the whole
 * sequence, leaving a marker's width of space around every moving point. */
function bounds(scene: Scene, actors: Actor[]) {
  const [x, y, w, h] = scene.view;
  const aspect = 5 / 3;
  const points = [
    ...actors.flatMap(({ frames }) =>
      frames.map(([, a, b]) => [a, b] as const),
    ),
    ...(scene.cones ?? []),
  ];
  const xs = points.map(([a]) => a);
  const ys = points.map(([, b]) => b);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const width = Math.max(
    w,
    h * aspect,
    (right - left) / 0.915,
    (aspect * (bottom - top)) / 0.863,
  );
  const height = width / aspect;
  const margin = width * 0.041;
  return {
    x: round(clamp(x + (w - width) / 2, right + margin - width, left - margin)),
    y: round(
      clamp(y + (h - height) / 2, bottom + margin - height, top - margin),
    ),
    width: round(width),
    height: round(height),
    unit: round(width) / 500,
  };
}

const offsets: Point[] = [
  [0, -23],
  [0, 23],
  [-24, 0],
  [24, 0],
  [-19, -18],
  [19, -18],
  [-19, 18],
  [19, 18],
];

/** Pick one offset for the entire move so initials stay put through a pass.
 * Work in 500 × 300 display units, including the small-area marker scale. */
function labels(scene: Scene, actors: Actor[], box: ReturnType<typeof bounds>) {
  const result = new Map<string, Point>();
  if (!scene.tracks.p) return result;
  const scale = scene.markerScale ?? 1;
  const puckRadius = scene.focus === "p" ? 9 : 7;
  const project = ([x, y]: Point): Point => [
    (x - box.x) / box.unit,
    (y - box.y) / box.unit,
  ];
  const samples = Array.from(
    { length: 101 },
    (_, time) =>
      new Map(actors.map(({ id, frames }) => [id, project(at(frames, time))])),
  );
  const cones = scene.cones?.map(project) ?? [];
  for (const { id } of actors) {
    if (id === "p") continue;
    // Reserve the initials' full box, including the puck's white edge.
    const halfWidth = id.replace(/^-/, "").length > 1 ? 11 : 7;
    const nearPuck = samples.some((frame) => {
      const player = frame.get(id);
      const puck = frame.get("p");
      return (
        player &&
        puck &&
        Math.hypot(
          Math.max(0, Math.abs(player[0] - puck[0]) - halfWidth * scale),
          Math.max(0, Math.abs(player[1] - puck[1]) - 9 * scale),
        ) <= puckRadius
      );
    });
    if (!nearPuck) continue;
    let best = -Infinity;
    for (const [dx, dy] of offsets) {
      let worst = Infinity;
      let total = 0;
      for (const frame of samples) {
        const player = frame.get(id);
        if (!player) continue;
        const cx = player[0] + dx * scale;
        const cy = player[1] + dy * scale;
        let margin = Math.min(cx - 13, 487 - cx, cy - 10, 290 - cy);
        const gap = (a: number, b: number) =>
          Math.hypot(
            Math.max(0, Math.abs(cx - a) - 11 * scale),
            Math.max(0, Math.abs(cy - b) - 9 * scale),
          );
        for (const [other, [a, b]] of frame.entries()) {
          if (other === id) continue;
          margin = Math.min(
            margin,
            gap(a, b) - (other === "p" ? puckRadius : 15 * scale),
          );
          const placed = result.get(other);
          if (placed)
            margin = Math.min(
              margin,
              gap(a + placed[0] * scale, b + placed[1] * scale) - 11 * scale,
            );
        }
        for (const [a, b] of cones) margin = Math.min(margin, gap(a, b) - 6);
        worst = Math.min(worst, margin);
        total += Math.min(margin, 6);
      }
      const score = worst + total / 180;
      if (score > best) {
        result.set(id, [dx, dy]);
        best = score;
      }
    }
  }
  return result;
}

export function layout(scene: Scene) {
  const actors = Object.entries(scene.tracks).map(([id, track]) => ({
    id,
    frames: course(track),
  }));
  const box = bounds(scene, actors);
  const places = labels(scene, actors, box);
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
    facing,
    puck: actors.find(({ id }) => id === "p")?.frames,
  };
}
