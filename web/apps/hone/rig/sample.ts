// Interpolate the drawing in the player's frame. Blending raw rink positions
// through a turn would narrow the shoulders, fold the legs and shorten the stick.
import { Line3, MathUtils, Vector3 } from "three";
import type { Stance } from "./pose";

const missing = 3;
const ft = 1 / 0.3048;
const tau = 2 * Math.PI;
type Frames = readonly (Stance | null)[];

export function emptyStance(): Stance {
  return {
    points: new Float32Array(63).fill(Number.NaN),
    as: new Uint8Array(21).fill(missing),
    sure: new Uint8Array(21),
    head: { turn: 0, tip: 0, as: missing, sure: 0 },
  };
}

function copy(to: Stance, from: Stance) {
  to.points.set(from.points);
  to.as.set(from.as);
  to.sure.set(from.sure);
  Object.assign(to.head, from.head);
}

function present(frame: Stance, first: number, last: number) {
  for (let i = first; i <= last; i++) {
    if (frame.as[i] === missing) return false;
    for (let j = 3 * i; j < 3 * i + 3; j++)
      if (!Number.isFinite(frame.points[j])) return false;
  }
  return true;
}

function facing({ points: p }: Stance) {
  // A left hip lies 90 degrees to the left of a skater's forward direction.
  const x = (p[9] as number) - (p[6] as number);
  const y = (p[10] as number) - (p[7] as number);
  return Math.atan2(-x, y);
}

function wrap(angle: number) {
  const delta = angle % tau;
  if (delta > Math.PI) return delta - tau;
  return delta < -Math.PI ? delta + tau : delta;
}

// A single abrupt reversal in a coarse track can spin the player almost 180
// degrees in one sample. Share just such a turn over the adjacent intervals,
// without pulling motion across a gap or moving the ends of a run.
function burst(frames: Frames, i: number) {
  const a = frames[i],
    b = frames[i + 1];
  if (!a || !b || !present(a, 0, 13) || !present(b, 0, 13)) return 0;
  const jump = wrap(facing(b) - facing(a));
  return jump * MathUtils.smoothstep(Math.abs(jump), Math.PI / 3, Math.PI / 2);
}

function correction(frames: Frames, i: number) {
  if (!frames[i - 1] || !frames[i + 1]) return 0;
  return (
    0.35 * (burst(frames, i) - burst(frames, i - 1)) +
    0.12 * (burst(frames, i + 1) - burst(frames, i - 2))
  );
}

function key(frames: Frames, i: number, exact: boolean) {
  const frame = frames[i];
  if (!frame || !present(frame, 0, 13)) return null;
  const { points: p } = frame;
  const angle = facing(frame);
  return {
    frame,
    x: ((p[6] as number) + (p[9] as number)) / 2,
    y: ((p[7] as number) + (p[10] as number)) / 2,
    angle,
    cos: Math.cos(angle),
    sin: Math.sin(angle),
    turn: angle + (exact ? 0 : correction(frames, i)),
  };
}
type Key = NonNullable<ReturnType<typeof key>>;

// Monotone cubic Hermite. Zero velocity at a reversal keeps a blade above
// the ice and does not swing a limb past a measured stop.
function tangent(before: number, after: number) {
  return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
}

function curve(
  a: number | undefined,
  b: number,
  c: number,
  d: number | undefined,
  t: number,
) {
  const move = c - b;
  const start = a === undefined ? move : tangent(b - a, move);
  const end = d === undefined ? move : tangent(move, d - c);
  return (
    b +
    t *
      (start + t * (3 * move - 2 * start - end + t * (start + end - 2 * move)))
  );
}

function angle(
  a: number | undefined,
  b: number,
  c: number,
  d: number | undefined,
  t: number,
) {
  const next = b + wrap(c - b);
  return curve(
    a === undefined ? a : b + wrap(a - b),
    b,
    next,
    d === undefined ? d : next + wrap(d - c),
    t,
  );
}

function coordinate(k: Key, at: number, axis: number) {
  const p = k.frame.points;
  if (axis === 2) return p[at + 2] as number;
  const x = (p[at] as number) - k.x;
  const y = (p[at + 1] as number) - k.y;
  return axis === 0 ? x * k.cos + y * k.sin : y * k.cos - x * k.sin;
}

function bearing(k: Key, at: number) {
  const p = k.frame.points;
  return (
    Math.atan2(
      (p[at + 1] as number) - (p[at - 2] as number),
      (p[at] as number) - (p[at - 3] as number),
    ) - k.angle
  );
}

function length(k: Key, at: number) {
  const p = k.frame.points;
  return Math.hypot(
    (p[at] as number) - (p[at - 3] as number),
    (p[at + 1] as number) - (p[at - 2] as number),
    (p[at + 2] as number) - (p[at - 1] as number),
  );
}

function handDifference({ points: p }: Stance) {
  const distance = (i: number) =>
    Math.hypot(
      (p[i] as number) - (p[54] as number),
      (p[i + 1] as number) - (p[55] as number),
      (p[i + 2] as number) - (p[56] as number),
    );
  return distance(24) - distance(39);
}

function upper(frame: Stance) {
  return frame.topHand ?? (handDifference(frame) > 0 ? "L" : "R");
}

const shaft = new Line3();
const wrist = new Vector3();
const nearestGrip = new Vector3();

// Match the grip tolerance in the pose solver. When one key has a hand
// on the stick and the other has a free wrist, use the whole interval to
// open the hand. A distance threshold alone can unwind it in one step.
function lowerGrip(frame: Stance, side: "R" | "L") {
  if (!present(frame, 18, 20)) return 0;
  const p = frame.points;
  shaft.start.fromArray(p, 54);
  shaft.end.fromArray(p, 57);
  if (shaft.distanceSq() === 0) return 0;
  wrist.fromArray(p, side === "R" ? 24 : 39);
  shaft.closestPointToPoint(wrist, true, nearestGrip);
  return (
    1 -
    MathUtils.smoothstep(wrist.distanceTo(nearestGrip), 0.04 * ft, 0.13 * ft)
  );
}

function release(
  frames: Frames,
  i: number,
  b: Stance,
  c: Stance,
  t: number,
): Stance["release"] {
  const from = present(b, 18, 20);
  // Use the same tie-break as the pose at each endpoint. The apparent
  // order of the wrists can reverse in a projection while the grip stays put.
  const hand = (k: number, frame: Stance) =>
    frame.topHand ?? grip(frames, k, frame) ?? upper(frame);
  const top = from ? hand(i, b) : hand(i + 1, c);
  if (from && present(c, 18, 20) && top !== hand(i + 1, c)) return;
  const lower = top === "L" ? "R" : "L";
  const start = lowerGrip(b, lower);
  const end = lowerGrip(c, lower);
  if (start === end) return;
  // Integral indices never get a release hint. Their fitted corrections
  // include the resolved grip and any adjustment for an abrupt body turn.
  const edge = sample(frames, start ? i : i + 1);
  if (!edge) return;
  const other = start && end ? sample(frames, i + 1) : undefined;
  return { lower, edge, other: other ?? undefined, weight: start ? 1 - t : t };
}

// Some fitted wrists overlap. Resolve a tie from the nearest unambiguous
// grip in this uninterrupted stretch, independently of playback direction.
function grip(frames: Frames, i: number, out: Stance) {
  const limit = 0.09 * ft;
  // Bound the work even if neither glove ever separates in a long path.
  const radius = 24;
  if (!present(out, 18, 20) || Math.abs(handDifference(out)) >= limit) return;
  let score = 0;
  for (const step of [-1, 1]) {
    for (let j = i; Math.abs(j - i) <= radius; j += step) {
      const f = frames[j];
      if (!f || !present(f, 0, 13) || !present(f, 18, 20)) break;
      const distance = handDifference(f);
      score += distance / (1 + Math.abs(j - i));
      if (Math.abs(distance) >= limit) break;
    }
  }
  if (score !== 0) return score > 0 ? "L" : "R";
}

// Endpoint motion is in feet per observation. Correct the ankle by the
// same hip turn used for the body when a sudden rotation is being eased.
function travel(k: Key, at: number, axis: number) {
  const p = k.frame.points;
  const delta = k.turn - k.angle;
  if (!delta) return p[at + axis] as number;
  const x = Number(p[at]) - k.x,
    y = Number(p[at + 1]) - k.y;
  return axis === 0
    ? k.x + x * Math.cos(delta) - y * Math.sin(delta)
    : k.y + x * Math.sin(delta) + y * Math.cos(delta);
}

function glide(
  a: Key | null,
  b: Key,
  c: Key | null,
  d: Key | null,
  t: number,
  at: number,
  direction: number,
) {
  const ankle = at / 3;
  const quality = (k: Key) => {
    const q = k.frame.sure[ankle] ?? 0;
    const grade = k.frame.as[ankle] ?? 3;
    if (grade === 2) return 0.25;
    if (q) return MathUtils.smoothstep(q, 14, 70);
    return grade === 0 ? 1 : 0.5;
  };
  let dx = 0,
    dy = 0,
    run = 0,
    cx = 0,
    cy = 0,
    bend = 0;
  function add(k: Key, l: Key, w: number) {
    const x = travel(l, at, 0) - travel(k, at, 0);
    const y = travel(l, at, 1) - travel(k, at, 1);
    dx += x * w;
    dy += y * w;
    cx += (l.x - k.x) * w;
    cy += (l.y - k.y) * w;
    run += Math.hypot(x, y) * w;
    bend += Math.abs(wrap(l.turn - k.turn)) * w;
  }
  // Quadratic B-spline weights smooth three successive displacements.
  // Ends use one-sided motion rather than reaching across a missing frame.
  const w0 = a ? 0.5 * (1 - t) ** 2 : 0;
  const w2 = c && d ? 0.5 * t * t : 0;
  if (a) add(a, b, c ? w0 : 1);
  if (c) add(b, c, 1 - w0 - w2);
  if (c && d && w2) add(c, d, w2);
  const speed = Math.hypot(dx, dy);
  if (speed <= 0.13) return direction;
  // A runner can glide in either direction. Compare its unoriented
  // line to the knee heading and let go at a stop or sideways pivot.
  const delta = Math.atan2(dy, dx) - direction;
  const swing = 0.5 * Math.atan2(Math.sin(2 * delta), Math.cos(2 * delta));
  // During a butterfly or a planted pivot the ankles can sweep sideways
  // while the pelvis barely moves. Retain the knee-derived turn then.
  const tracking = (dx * cx + dy * cy) / (speed * speed);
  const trust =
    MathUtils.smoothstep(tracking, 0.1, 0.55) *
    MathUtils.smoothstep(speed, 0.13, 0.63) *
    MathUtils.smoothstep(speed / run, 0.5, 0.96) *
    MathUtils.smoothstep(Math.abs(Math.cos(delta)), 0.08, 0.7) *
    (1 - MathUtils.smoothstep(bend, 0.18, 0.76)) *
    MathUtils.lerp(
      quality(b),
      c ? quality(c) : quality(b),
      MathUtils.smoothstep(t, 0, 1),
    );
  return direction + 0.96 * trust * MathUtils.clamp(swing, -0.85, 0.85);
}

function fillSkate(
  stance: Stance,
  first: number,
  yaw: number,
  a: Key | null,
  b: Key,
  c: Key | null,
  d: Key | null = null,
  t = 0,
) {
  if (present(stance, first, first + 1)) return;
  const { points: p } = stance;
  const right = first === 14;
  const ankle = right ? 0 : 15;
  const knee = right ? 3 : 12;
  const hip = right ? 6 : 9;
  const x = p[ankle] as number,
    y = p[ankle + 1] as number,
    z = p[ankle + 2] as number;
  const dx = x - (p[hip] as number),
    dy = y - (p[hip + 1] as number);
  const side = dy * Math.cos(yaw) - dx * Math.sin(yaw);
  const bend =
    ((p[knee + 1] as number) - y + dy / 2) * Math.cos(yaw) -
    ((p[knee] as number) - x + dx / 2) * Math.sin(yaw);
  const turnout = MathUtils.clamp(0.65 * bend + 0.25 * side, -0.7, 0.7);
  const wide =
    MathUtils.smoothstep(Math.abs(side), 0.85, 1.5) *
    (1 - MathUtils.smoothstep(p[knee + 2] as number, 0.75, 1.4));
  const toe = yaw + MathUtils.lerp(turnout, right ? -1.2 : 1.2, wide);
  const rise = Math.max(0, z - 0.12 * ft);
  const support = (1 - wide) * (1 - MathUtils.smoothstep(rise, 0.05, 0.31));
  const direction = MathUtils.lerp(
    toe,
    glide(a, b, c, d, t, ankle, toe),
    support,
  );
  const pitch = -Math.min(0.2, 0.5 * Math.max(0, rise - 0.05));
  for (let j = 0; j < 2; j++) {
    const along = (j ? 0.19 : -0.09) * ft;
    const ahead = along * Math.cos(pitch) + 0.12 * ft * Math.sin(pitch);
    const i = first + j;
    p[3 * i] = x + ahead * Math.cos(direction);
    p[3 * i + 1] = y + ahead * Math.sin(direction);
    p[3 * i + 2] = Math.max(
      0,
      rise * MathUtils.smoothstep(rise, 0.04, 0.13) +
        along * Math.sin(pitch) +
        0.12 * ft * (1 - Math.cos(pitch)),
    );
    stance.as[i] = 2;
    stance.sure[i] = 0;
  }
}

/**
 * Fractional frame number on a single path. A missing frame has a half-frame
 * boundary on either side. Hands can stay visible through a stick gap.
 * Exact mode preserves all source marks at integral indices, including absent
 * skate turns, and skips the burst correction. Input stays read-only.
 */
export function sample(
  frames: Frames,
  index: number,
  into?: Stance,
  exact = false,
): Stance | null {
  const nearest = frames[Math.floor(index + 0.5)];
  if (!nearest || !present(nearest, 0, 13)) return null;
  const result = into && !frames.includes(into) ? into : emptyStance();
  if (exact && "topHand" in result) delete result.topHand;
  if (result.release) delete result.release;
  return interpolate(frames, index, nearest, result, exact);
}

function interpolate(
  frames: Frames,
  index: number,
  nearest: Stance,
  result: Stance,
  exact: boolean,
): Stance | null {
  const i = Math.floor(index);
  const b = key(frames, i, exact);
  const c = key(frames, i + 1, exact);
  const t = index - i;
  if (!b || !c || (!t && b.turn === b.angle)) {
    copy(result, nearest);
    if (!exact) {
      result.topHand = grip(frames, Math.floor(index + 0.5), result);
      const yaw = facing(nearest);
      if (!present(result, 14, 17)) {
        const current = b ?? c;
        if (!current) return null;
        const before = b ? key(frames, i - 1, false) : null;
        const after = b ? c : key(frames, i + 2, false);
        fillSkate(result, 14, yaw, before, current, after);
        fillSkate(result, 16, yaw, before, current, after);
      }
    }
    return result;
  }
  const a = key(frames, i - 1, exact);
  const d = key(frames, i + 2, exact);
  const cx = curve(a?.x, b.x, c.x, d?.x, t);
  const cy = curve(a?.y, b.y, c.y, d?.y, t);
  const yaw = angle(a?.turn, b.turn, c.turn, d?.turn, t);
  const adjusted =
    Math.abs(wrap(yaw - angle(a?.angle, b.angle, c.angle, d?.angle, t))) > 1e-6;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const p = result.points;
  function marks(first: number, last: number, from: Key, to: Key) {
    const l = a && present(a.frame, first, last) ? a : null;
    const r = d && present(d.frame, first, last) ? d : null;
    const hold = from === to;
    const value = (at: number, axis: number) =>
      hold
        ? coordinate(from, at, axis)
        : curve(
            l ? coordinate(l, at, axis) : undefined,
            coordinate(from, at, axis),
            coordinate(to, at, axis),
            r ? coordinate(r, at, axis) : undefined,
            t,
          );
    for (let j = first; j <= last; j++) {
      const at = 3 * j;
      p[at + 2] = value(at, 2);
      if (j > 18) {
        // Swing about the butt, then the heel. Interpolate height and
        // azimuth instead of cutting the chord through a fast shot.
        const turn =
          yaw +
          (hold
            ? bearing(from, at)
            : angle(
                l ? bearing(l, at) : undefined,
                bearing(from, at),
                bearing(to, at),
                r ? bearing(r, at) : undefined,
                t,
              ));
        const size = MathUtils.lerp(length(from, at), length(to, at), t);
        const rise = (p[at + 2] as number) - (p[at - 1] as number);
        const flat = Math.sqrt(Math.max(0, size * size - rise * rise));
        p[at] = (p[at - 3] as number) + flat * Math.cos(turn);
        p[at + 1] = (p[at - 2] as number) + flat * Math.sin(turn);
      } else {
        const x = value(at, 0),
          y = value(at, 1);
        p[at] = cx + x * cos - y * sin;
        p[at + 1] = cy + x * sin + y * cos;
      }
      result.as[j] = Math.max(
        from.frame.as[j] as number,
        t ? (to.frame.as[j] as number) : 0,
        adjusted || (hold && t > 0) ? 1 : 0,
      );
      result.sure[j] = Math.round(
        MathUtils.lerp(
          from.frame.sure[j] as number,
          to.frame.sure[j] as number,
          t,
        ),
      );
    }
  }
  marks(0, 13, b, c);
  for (let j = 14; j <= 18; j += 2) {
    const last = j === 18 ? 20 : j + 1;
    if (!present(nearest, j, last)) {
      p.fill(Number.NaN, j * 3, (last + 1) * 3);
      result.as.fill(missing, j, last + 1);
      result.sure.fill(0, j, last + 1);
      if (j < 18 && !exact) fillSkate(result, j, yaw, a, b, c, d, t);
    } else {
      marks(
        j,
        last,
        present(b.frame, j, last) ? b : c,
        present(c.frame, j, last) ? c : b,
      );
    }
  }
  if (!exact) {
    result.topHand = grip(frames, Math.floor(index + 0.5), result);
    if (t && present(nearest, 18, 20)) {
      const change = release(frames, i, b.frame, c.frame, t);
      if (change) result.release = change;
    } else if (t) {
      // Only the missing half of this interval may soften the upper hand.
      // Evaluate the visible side of the cutoff once to recover the last
      // grip. No stick points are filled and no body gap is crossed.
      const seen = t < 0.5 ? c.frame : b.frame;
      if (present(seen, 18, 20)) {
        const edge = interpolate(frames, i + 0.5, seen, emptyStance(), false);
        if (edge) {
          edge.topHand = upper(seen);
          result.release = { edge, weight: 1 - Math.abs(2 * t - 1) };
        }
      }
    }
  }
  const h = result.head;
  const l = b.frame.head,
    r = c.frame.head;
  if (l.as === missing || r.as === missing) Object.assign(h, nearest.head);
  else {
    const local = (k: Key) => MathUtils.degToRad(k.frame.head.turn) - k.angle;
    const before = a && a.frame.head.as !== missing ? a : null;
    const after = d && d.frame.head.as !== missing ? d : null;
    h.turn = MathUtils.radToDeg(
      wrap(
        yaw +
          angle(
            before ? local(before) : undefined,
            local(b),
            local(c),
            after ? local(after) : undefined,
            t,
          ),
      ),
    );
    h.tip = curve(
      before?.frame.head.tip,
      l.tip,
      r.tip,
      after?.frame.head.tip,
      t,
    );
    h.as = Math.max(l.as, t ? r.as : 0, adjusted ? 1 : 0);
    h.sure = Math.round(MathUtils.lerp(l.sure, r.sure, t));
  }
  return result;
}
