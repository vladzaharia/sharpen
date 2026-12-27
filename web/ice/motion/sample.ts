import {
  type Fit,
  FOOT,
  P,
  type Piece,
  type Stance,
  type Track,
} from "./stance";

// Catmull-Rom between two fitted samples. Fitted directions are normalized
// again by the solver. Confidence and contacts must stay in their ranges.
function cubic(
  list: Float32Array,
  out: Float32Array,
  size: number,
  i: number,
  u: number,
  stick?: Float32Array,
  start = 0,
) {
  const width = out.length;
  const a = Math.max(0, i - 1) * width;
  const b = i * width;
  const c = Math.min(size - 1, i + 1) * width;
  const d = Math.min(size - 1, i + 2) * width;
  for (let n = 0; n < width; n++) {
    const gear = stick && n >= start;
    const p = list[(gear && !stick[i - 1] ? b : a) + n] as number;
    const q = list[b + n] as number;
    const r = list[c + n] as number;
    const s = list[(gear && !stick[i + 2] ? c : d) + n] as number;
    out[n] =
      q +
      0.5 *
        u *
        (r - p + u * (2 * p - 5 * q + 4 * r - s + u * (3 * (q - r) + s - p)));
  }
}

function bounded(
  list: Float32Array,
  out: Float32Array,
  size: number,
  i: number,
  u: number,
) {
  const a = i * out.length;
  const b = Math.min(size - 1, i + 1) * out.length;
  for (let n = 0; n < out.length; n++) {
    const before = list[a + n] as number;
    out[n] = before + u * ((list[b + n] as number) - before);
  }
}

function sample(
  piece: Piece,
  step: number,
  t: number,
  into: Stance,
  xFt: number,
  yFt: number,
) {
  const { size, points } = piece;
  const f = Math.min(size - 1, Math.max(0, (t - piece.from) / step));
  const i = Math.min(Math.max(0, size - 2), Math.floor(f));
  const u = f - i;
  cubic(points, into.points, size, i, u, piece.stick, 3 * P.butt);
  cubic(piece.skates, into.skates, size, i, u);
  cubic(piece.tips, into.tips, size, i, u);
  cubic(piece.look, into.look, size, i, u);
  cubic(piece.ways, into.ways, size, i, u, piece.stick, 18);
  bounded(piece.onIce, into.onIce, size, i, u);
  bounded(piece.hold, into.hold, size, i, u);
  bounded(piece.known, into.known, size, i, u);
  // A missing stick is a break, including between two observations.
  const near = Math.round(f);
  into.stick =
    (piece.stick[near] as number) && Math.abs(near - f) < 1e-5
      ? 1
      : piece.stick[i] && piece.stick[i + 1]
        ? 1
        : 0;
  into.shoots = (piece.lower[near] as number) < 0 ? "left" : "right";
  const dx = (xFt - 100) * FOOT;
  const dz = (42.5 - yFt) * FOOT;
  for (let j = 0; j < into.points.length; j += 3) {
    into.points[j] = (into.points[j] as number) - dx;
    into.points[j + 2] = (into.points[j + 2] as number) - dz;
  }
  if (!into.stick) {
    into.points.fill(0, 3 * P.butt);
    into.hold.fill(0);
    into.known.fill(0, P.butt, P.toe + 1);
  }
  const next = 51 * Math.min(size - 1, i + 1);
  for (let k = 0; k < 3; k++)
    into.velocity[k] =
      ((points[next + 3 * P.rHip + k] as number) +
        (points[next + 3 * P.lHip + k] as number) -
        (points[51 * i + 3 * P.rHip + k] as number) -
        (points[51 * i + 3 * P.lHip + k] as number)) /
      (2 * step);
}

export function sampler({ pieces, step }: Fit): Track | null {
  const begin = pieces[0],
    end = pieces.at(-1);
  if (!begin || !end) return null;
  return {
    from: begin.from,
    to: end.from + (end.size - 1) * step,
    shoots: (begin.lower[0] as number) < 0 ? "left" : "right",
    at(t, into, xFt = 100, yFt = 42.5) {
      for (const piece of pieces) {
        if (t < piece.from - 1e-6) return false;
        if (t <= piece.from + (piece.size - 1) * step + 1e-6) {
          sample(piece, step, t, into, xFt, yFt);
          return true;
        }
      }
      return false;
    },
  };
}
