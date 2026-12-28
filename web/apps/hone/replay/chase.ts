// The picture that stays on somebody by the record's own places, so it holds them
// where the film's marks are lost. The same pace and the same framing as `follow.ts`.
import type { XY } from "../../../../src/team/coaching/record/form";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { glide } from "./camera-motion";
import { aim, framed } from "./follow";
import { type Camera, camera, type Mark, type Pose } from "./lens";
import type { Whose } from "./trails";

/** Where they stand in the panorama, and how tall they are there. */
export type Target = { x: number; y: number; tall: number };
export type Chase = {
  /** Another one is another person: the picture lets the old one go. */
  key: string;
  at(seconds: number): Target | undefined;
};
export type Chased = {
  view: Camera;
  velocity?: Pose;
  seconds: number;
  /** When they last had a place. */
  seen: number;
};

const RATE = 10;
/** Feet, skates and helmet included. */
const TALL = 6.2;
/** The pan runs behind by about this much. */
const AHEAD = 0.3;
/** How long the picture rests where they were last seen. */
const REST = 3;

export function chaseOf(
  key: string,
  whose: Whose,
  film: (place: XY) => Mark | null,
  /** How high a canvas pixel is beside how wide. */
  stretch = 1,
): Chase {
  let kept: { tenth: number; two: (Target | undefined)[] } | undefined;
  const target = (place: XY | null): Target | undefined => {
    const mark = place && film(place);
    if (!place || !mark) return;
    // The panorama draws a foot larger where the ice is nearer.
    const feet = [
      [3, 0],
      [0, 3],
    ].map(([dx = 0, dy = 0]) => {
      const a = film([place[0] - dx, place[1] - dy]);
      const b = film([place[0] + dx, place[1] + dy]);
      return a && b ? Math.hypot(b.x - a.x, (b.y - a.y) * stretch) / 6 : 0;
    });
    const tall = (Math.max(...feet) * TALL) / stretch;
    return tall ? { x: mark.x, y: mark.y, tall } : undefined;
  };
  return {
    key,
    at(seconds) {
      const tenth = Math.floor(seconds * RATE + 1e-6);
      if (kept?.tenth !== tenth)
        kept = {
          tenth,
          two: whose
            .read(tenth / RATE, (tenth + 1) / RATE)
            .map((point) => target(point.ice)),
        };
      const [a, b] = kept.two;
      const k = seconds * RATE - tenth;
      if (!a || !b) return k < 0.5 ? a : b;
      const mix = (one: keyof Target) => a[one] + (b[one] - a[one]) * k;
      return { x: mix("x"), y: mix("y"), tall: mix("tall") };
    },
  };
}

const box = ({ x, y, tall }: Target): ReplaySpot => [
  0,
  x,
  y,
  tall * 0.5,
  tall,
  null,
  null,
  2,
  0,
  1,
  0,
  0,
  1,
  0,
  null,
];

/** The next picture. None: they are nowhere, and the play has the camera again. */
export function stay(
  from: Camera,
  who: Chase,
  seconds: number,
  prior?: Chased,
  still = false,
): Chased | undefined {
  const dt = prior ? seconds - prior.seconds : -1;
  if (prior && !dt) return prior;
  const going = dt > 0 && dt < 1 ? prior : undefined;
  const here = who.at(seconds);
  const spot = here && box(here);
  const rest = () =>
    going && seconds - going.seen <= REST
      ? { ...going, seconds, velocity: undefined }
      : undefined;
  if (!spot) return rest();
  const view = going?.view ?? from;
  const ahead = going && who.at(seconds + AHEAD);
  const goal = (ahead && aim(view, box(ahead))) ?? aim(view, spot);
  if (!goal) return rest();
  const seen = seconds;
  // With less motion the picture steps along instead of gliding.
  if (!going) return { view: goal, seconds, seen };
  if (still && framed(view, spot)) return { view, seconds, seen };
  if (still) return { view: goal, seconds, seen };
  const [a, b, c] = going.view.pose;
  const [yaw, pitch, field] = goal.pose;
  const reach = Math.min(48, 0.45 * c + 0.8 * Math.abs(yaw - a));
  const speed = going.velocity;
  const [x, dx] = glide(a, yaw, speed?.[0], dt, 0.15, reach);
  const [y, dy] = glide(b, pitch, speed?.[1], dt, 0.18, 24);
  const [z, dz] = glide(c, field, speed?.[2], dt, 0.4, 16);
  const next = camera(view.lens, [x, y, z]);
  if (framed(next, spot))
    return { view: next, velocity: [dx, dy, dz], seconds, seen };
  // Pan only as far as it takes to keep them in the picture.
  const straight = aim(view, spot);
  if (!straight) return rest();
  let [low, high, view2] = [0, 1, straight];
  for (let i = 0; i < 6; i++) {
    const t = (low + high) / 2;
    const [p, q, r] = straight.pose;
    const between = camera(view.lens, [
      x + t * (p - x),
      y + t * (q - y),
      z + t * (r - z),
    ]);
    if (framed(between, spot)) [high, view2] = [t, between];
    else low = t;
  }
  return { view: view2, seconds, seen };
}

/** Who of them stands where somebody in the picture was pressed. */
export function pressed<One>(
  spot: ReplaySpot,
  list: readonly One[],
  at: (one: One) => Target | undefined,
  stretch = 1,
): One | undefined {
  let [found, least]: [One | undefined, number] = [
    undefined,
    Math.max(40, (spot[4] * stretch) / 2),
  ];
  for (const one of list) {
    const here = at(one);
    const far = here
      ? Math.hypot(spot[1] - here.x, (spot[2] - here.y) * stretch)
      : least;
    if (far < least) [found, least] = [one, far];
  }
  return found;
}

/** The mark of the film that stands where they are. */
export function nearest(
  spots: readonly ReplaySpot[],
  { x, y, tall }: Target,
  stretch = 1,
): ReplaySpot | undefined {
  let [found, least]: [ReplaySpot | undefined, number] = [
    undefined,
    Math.max(40, (tall * stretch) / 2),
  ];
  for (const spot of spots) {
    const far = Math.hypot(spot[1] - x, (spot[2] - y) * stretch);
    if (spot[7] && far < least) [found, least] = [spot, far];
  }
  return found;
}
