// What he did, and what works better: takes a stance and gives the better one
// for one topic, and the few numbers that tell the difference. For drawing only.
import { Vector3 } from "three";
import { newStance, P, type Stance } from "./track";

export type Topic = "knees" | "stick" | "chest" | "gap";
export const TOPICS: Record<Topic, string> = {
  knees: "Bend the knees",
  stick: "Stick on the ice",
  chest: "Chest and head up",
  gap: "Between puck and net",
};
/** First settings. One place to change them. */
export const AIM = {
  /** Knee in a ready stance, degrees; 180 is a straight leg. */
  knee: 112,
  /** No more than this at once, meters. */
  drop: 0.2,
  /** Trunk from upright, degrees. */
  trunk: 42,
  /** Blade ahead of the skates and to the side one shoots from, meters. */
  blade: { ahead: 1.05, aside: 0.32 },
};

const UPPER = [P.neck, P.head, P.rWrist, P.rElbow, P.rShoulder, P.lShoulder, P.lElbow, P.lWrist] as const;
const HIPS = [P.rHip, P.lHip] as const;
const point = (s: Stance, n: number) => new Vector3().fromArray(s.points, 3 * n);
const middle = (s: Stance, a: number, b: number) => point(s, a).add(point(s, b)).multiplyScalar(0.5);
const deg = (r: number) => (r * 180) / Math.PI;

export function copy(from: Stance, into: Stance = newStance()): Stance {
  for (const key of ["points", "velocity", "skates", "onIce", "look", "hold", "ways", "known"] as const) into[key].set(from[key]);
  into.stick = from.stick;
  into.shoots = from.shoots;
  return into;
}

/** Ahead of the hips, flat on the ice. */
export function ahead(s: Stance) {
  const across = point(s, P.lHip).sub(point(s, P.rHip));
  return new Vector3(-across.z, 0, across.x).normalize();
}

export type Numbers = {
  /** Degrees; 180 is straight. Right, left. */
  knees: [number, number];
  /** Meters above the ice. */
  hips: number;
  blade: number | null;
  /** Degrees from upright. */
  trunk: number;
  spot: [number, number];
};
export function measure(s: Stance): Numbers {
  const knee = (hip: number, at: number, ankle: number) =>
    deg(point(s, hip).sub(point(s, at)).angleTo(point(s, ankle).sub(point(s, at))));
  const hips = middle(s, P.rHip, P.lHip);
  const trunk = middle(s, P.rShoulder, P.lShoulder).sub(hips);
  return {
    knees: [knee(P.rHip, P.rKnee, P.rAnkle), knee(P.lHip, P.lKnee, P.lAnkle)],
    hips: hips.y,
    blade: s.stick ? Math.max(0, Math.min(point(s, P.heel).y, point(s, P.toe).y) - 0.03) : null,
    trunk: deg(trunk.angleTo(new Vector3(0, 1, 0))),
    spot: [hips.x, hips.z],
  };
}

const THIGH = 0.45;
const SHANK = 0.44;
/** How far hip and ankle are apart at a knee of this many degrees. */
const legAt = (knee: number) =>
  Math.sqrt(THIGH ** 2 + SHANK ** 2 - 2 * THIGH * SHANK * Math.cos((knee * Math.PI) / 180));

/** The better stance. amount: 0 as it was, 1 all of it. to: for "gap", the place on the ice, x and z. */
export function better(was: Stance, topic: Topic, amount = 1, to?: [number, number]): Stance {
  const s = copy(was);
  const shift = (points: readonly number[], by: Vector3) => {
    for (const n of points)
      for (let k = 0; k < 3; k++) s.points[3 * n + k] = (s.points[3 * n + k] as number) + by.getComponent(k);
  };
  const put = (n: number, at: Vector3) => at.toArray(s.points, 3 * n);
  const front = ahead(s);

  if (topic === "knees") {
    const now = measure(s);
    // The leg one stands on decides: the one that is bent more.
    const straight = Math.max(Math.min(...now.knees), 90);
    const drop = Math.min(AIM.drop, Math.max(0, legAt(straight) - legAt(AIM.knee))) * amount;
    // Low enough already: nothing to show.
    if (drop < 0.005) return s;
    const by = new Vector3(0, -drop, 0).addScaledVector(front, -drop * 0.45);
    shift(HIPS, by);
    shift(UPPER, by.clone().addScaledVector(front, drop * 0.35));
    if (s.stick) shift([P.butt], by.clone().addScaledVector(front, drop * 0.35));
    // Feet stay, legs keep their length: each knee goes where that leaves it, ahead over the toes.
    for (const [side, [hip, knee, ankle]] of (
      [
        [P.rHip, P.rKnee, P.rAnkle],
        [P.lHip, P.lKnee, P.lAnkle],
      ] as const
    ).entries()) {
      const [from, to, seen] = [point(s, hip), point(s, ankle), point(was, knee)];
      const [thigh, shank] = [seen.distanceTo(point(was, hip)), seen.distanceTo(to)];
      const line = to.clone().sub(from);
      const far = Math.min(line.length(), (thigh + shank) * 0.999);
      line.normalize();
      const along = (thigh * thigh + far * far - shank * shank) / (2 * far);
      const pole = seen.sub(from).addScaledVector(front, 0.25 * amount);
      pole.addScaledVector(line, -pole.dot(line)).normalize();
      pole.toArray(s.ways, 6 + 3 * side);
      put(knee, from.addScaledVector(line, along).addScaledVector(pole, Math.sqrt(Math.max(0, thigh * thigh - along * along))));
    }
  }

  if (topic === "stick" && s.stick) {
    const side = new Vector3(-front.z, 0, front.x).multiplyScalar(s.shoots === "right" ? 1 : -1);
    const feet = middle(s, P.rAnkle, P.lAnkle).setY(0);
    const spot = feet.addScaledVector(front, AIM.blade.ahead).addScaledVector(side, AIM.blade.aside).setY(0.035);
    const heel = point(s, P.heel);
    // A blade that is out in front already only comes down.
    const low = heel.clone().setY(0.035);
    const out = low.clone().sub(middle(s, P.rAnkle, P.lAnkle).setY(0)).dot(front);
    const want = out > 0.6 && out < 1.7 ? low : spot;
    const toeWas = point(s, P.toe).sub(heel);
    const flat = toeWas.clone().setY(0);
    if (flat.length() < 0.1) flat.copy(side);
    flat.normalize().multiplyScalar(0.29);
    const move = want.clone().sub(heel).multiplyScalar(amount);
    put(P.heel, heel.clone().add(move));
    put(P.toe, heel.clone().add(move).add(toeWas.lerp(flat, amount)));
    // The hands follow the shaft: the top one stays, the lower one goes along.
    const butt = point(s, P.butt);
    const shaft = point(s, P.heel).sub(butt).normalize();
    const lower = s.shoots === "right" ? P.rWrist : P.lWrist;
    const wrist = point(s, lower);
    const spotOn = butt.clone().addScaledVector(shaft, 0.46);
    put(lower, wrist.lerp(spotOn, amount));
    s.hold[s.shoots === "right" ? 0 : 1] = 1;
  }

  if (topic === "chest") {
    const hips = middle(s, P.rHip, P.lHip);
    const now = measure(s).trunk;
    const turn = ((Math.max(0, now - AIM.trunk) * Math.PI) / 180) * amount;
    const axis = new Vector3().crossVectors(new Vector3(0, 1, 0), front).normalize();
    const keep = [P.rWrist, P.lWrist, P.rElbow, P.lElbow] as number[];
    for (const n of UPPER) {
      const by = keep.includes(n) ? 0.35 : 1;
      put(n, point(s, n).sub(hips).applyAxisAngle(axis, -turn * by).add(hips));
    }
    const eyes = new Vector3().fromArray(s.look);
    const up = eyes.clone().setY(-0.06).normalize();
    eyes.lerp(up, amount).normalize().toArray(s.look);
    // The head stands up on the neck.
    const neck = point(s, P.neck);
    const head = point(s, P.head).sub(neck);
    const tall = new Vector3(0, 1, 0).addScaledVector(front, 0.2).normalize().multiplyScalar(head.length());
    put(P.head, neck.add(head.lerp(tall, amount * 0.6).setLength(tall.length())));
  }

  if (topic === "gap" && to) {
    const hips = middle(s, P.rHip, P.lHip);
    const by = new Vector3(to[0] - hips.x, 0, to[1] - hips.z).multiplyScalar(amount);
    shift(Array.from({ length: 17 }, (_, n) => n), by);
  }
  return s;
}

/** Between a puck carrier and the middle of the net, this many feet from the carrier. */
export function between(carrier: [number, number], net: [number, number], feet = 6): [number, number] {
  const [x, z] = [net[0] - carrier[0], net[1] - carrier[1]];
  const long = Math.hypot(x, z) || 1;
  const go = Math.min((feet * 0.3048) / long, 0.8);
  return [carrier[0] + x * go, carrier[1] + z * go];
}
