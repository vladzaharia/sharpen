import { at, group, ink, lime, line, path, rounded, snow } from "./arena.mjs";
import {
  blocker,
  catcher,
  charcoal,
  chest,
  dark,
  legPad,
  mask,
  shade,
  skate,
} from "./equipment.mjs";

const number = (x) => Math.round(x * 100) / 100;
const turn = (a, body) => group(`rotate(${number(a)})`, body);
const rad = Math.PI / 180;
const clamp = (x) => Math.max(0, Math.min(x, 1));
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x));
const lerp = (a, b, t) => a + (b - a) * t;

// Positive x is glove side. All vertical coordinates are measured from
// the skate edges, including as the pads roll onto the ice.
function pad(side, fraction, distance) {
  const weight = 1 - smooth((fraction - 0.27) / 0.35);
  const release = smooth((fraction - 0.62) / 0.25);
  const tilt = lerp(side < 0 ? 24 : 19, side < 0 ? 90 : 94, fraction);
  const x = side * lerp(62, side < 0 ? 64 : 39, fraction);
  const length = lerp(1, distance, fraction);
  // Support the outline on the ice. First the edge, then the toe,
  // then the long binding. Rotating around a fixed hip would lift the foot.
  const candidates = [
    [-36, 122],
    [-43, 107],
    [-43, 30],
    [-42, -42],
  ];
  const y =
    -Math.max(
      ...candidates.map(
        ([x, y]) =>
          -x * Math.sin(tilt * rad) + length * y * Math.cos(tilt * rad),
      ),
    ) -
    19 * weight;
  const foot =
    x + side * length * ((112 - 31 * fraction) * Math.sin(tilt * rad) + 5);
  const boot = at(
    number(foot),
    number(-23 * release),
    1,
    group(`scale(${side} 1)`, skate()),
  );
  return {
    x,
    y,
    drawing:
      boot +
      at(
        number(x),
        number(y),
        1,
        group(
          `scale(${side} 1) rotate(${number(-tilt)}) scale(1 ${number(length)})`,
          legPad(),
        ),
      ),
  };
}

function thigh(side, knee, hip) {
  const y = number(knee.y),
    x = number(knee.x * side);
  return group(
    `scale(${side} 1)`,
    rounded(
      `M-18 ${hip - 18}H65L${x + 47} ${y - 19} Q${x + 47} ${y + 12} ${x - 22} ${y + 5}L-9 ${hip + 51}Z`,
      dark,
      6,
    ) +
      path(
        `M57 ${hip + 4}L${x + 24} ${y - 30} ${x + 39} ${y - 16} ${x + 40} ${y - 27} 63 ${hip - 4}Z`,
        charcoal,
      ),
  );
}

// A sleeve between two moving joints. The elbow stays under the shoulder
// while the hand moves out. Cuff and sleeve always meet under the glove.
function sleeve(side, x, y, wx, wy) {
  const dx = number((wx - x) * side),
    dy = number(wy - y);
  const mid = number(dx * 0.36 + 13),
    bend = number(dy * 0.54 + 15);
  return at(
    number(x),
    number(y),
    1,
    group(
      `scale(${side} 1)`,
      rounded(
        `M-25-27Q19-31 31-13L${mid + 28} ${bend - 19}Q${mid + 31} ${bend - 10} ${dx + 23} ${dy + 10}L${dx - 4} ${dy + 36}Q${mid - 5} ${bend + 42} ${mid - 21} ${bend + 18}L-18 25Z`,
        charcoal,
        5,
      ) +
        path(
          `M-8 7L${mid - 2} ${bend + 6} ${dx + 10} ${dy} ${dx - 4} ${dy + 33}Q${mid - 3} ${bend + 36} ${mid - 18} ${bend + 16}Z`,
          dark,
        ) +
        line(`M${mid - 29} ${bend - 5}L${mid + 18} ${bend - 28}`, lime, 12) +
        line(`M${mid - 24} ${bend + 9}L${mid + 25} ${bend - 15}`, snow, 4),
    ),
  );
}

// Use the grip and the heel to set the paddle angle. The blade runs
// along the ice in front of the goalie throughout the stop.
function stick(x, y, heel) {
  const dx = heel - x,
    dy = 19 - y;
  const angle = -Math.atan2(dx, dy) / rad;
  const length = Math.hypot(dx, dy);
  const shaft = at(
    x,
    y,
    1,
    turn(
      angle,
      rounded("M-7-180H7V0H-7Z", snow, 5) +
        path("M-5-172H5V-130H-5Z", shade) +
        line("M-6-181H6", lime, 7) +
        line("M-6-166H6M-6-154H6M-6-142H6", dark, 6) +
        group(
          `scale(1 ${number(length / 184)})`,
          rounded("M-7-22H7L16 5V184H-15V6Z", snow, 5) +
            path("M-11 31 0 45V176H-11Z", shade) +
            path("M-10 66 12 87V135L-10 108Z", lime),
        ),
    ),
  );
  const blade = at(
    heel,
    19,
    1,
    path(
      "M-19-3H6L99-17Q117-18 113-1L107 10Q103 15 91 16H3L-8 13Z",
      ink,
      ink,
      4,
    ) +
      line("M8 2 86-9", charcoal, 4) +
      line("M53-1 59 12M66-4 72 11M79-6 85 10", charcoal, 3),
  );
  return (
    shaft +
    blade +
    at(x, y, 1, turn(lerp(22, 35, clamp((y + 207) / 112)), blocker()))
  );
}

// Solve the upper arm from the shoulder to the elbow. The catcher's
// cuff and pocket live in the forearm's coordinates, so both track the
// elbow through the butterfly, rebound and recovery with no wrist pivot.
function gloveArm(sx, sy, drop, reach, follow) {
  const ex = number(sx + 43 + 21 * reach);
  const ey = number(sy + 96 + 3 * drop);
  const dx = number(ex - sx),
    dy = number(ey - sy);
  const upper = at(
    number(sx),
    number(sy),
    1,
    rounded(
      `M-27-24Q16-31 32-4L${dx + 25} ${dy - 21}Q${dx + 37} ${dy + 11} ${dx + 5} ${dy + 28}Q${dx - 19} ${dy + 32} ${dx - 39} ${dy - 13}L-20 42Z`,
      charcoal,
      5,
    ) +
      path(
        `M-8 21L${dx - 11} ${dy - 5} ${dx + 5} ${dy + 24}Q${dx - 17} ${dy + 28} ${dx - 32} ${dy - 4}Z`,
        dark,
      ) +
      line(`M${dx - 45} ${dy - 22}L${dx + 6} ${dy - 48}`, lime, 12) +
      line(`M${dx - 39} ${dy - 9}L${dx + 16} ${dy - 36}`, snow, 4),
  );
  const direction = -11 + 23 * drop + 9 * follow;
  const lower = at(
    ex,
    ey,
    1,
    turn(
      direction,
      path("M-22-20Q-10-30 14-32L61-29V30L11 35Q-9 36-23 14Z", charcoal) +
        line("M-6-20Q5-29 14-32L61-29V30L11 35Q-9 36-23 14", ink, 6) +
        path("M-17 6Q-10 13 15 15L53 11V28L10 32Q-11 31-17 6Z", dark) +
        at(31, 0, 1, catcher()),
    ),
  );
  return { upper, lower };
}

export function keeper({
  drop = 0,
  push = 0,
  follow = 0,
  load = 0,
  recovery = 0,
} = {}) {
  // Rise on the opposite skate first so the push stays directed into the rebound.
  const near = drop * (1 - smooth((recovery - 0.43) / 0.57));
  const far = drop * (1 - smooth(recovery / 0.6));
  const lead = pad(-1, near, 1.27),
    trail = pad(1, smooth((far - 0.04) / 0.94), 0.83);
  const hip = number(-207 + 34 * near + 46 * far + 11 * load);
  const lean = -5 - 7 * push + 3 * follow;
  const reach = number(-10 - 24 * push - 8 * follow);
  const handX = number(-138 - 27 * push - 8 * follow);
  const handY = number(hip + 19 - 13 * drop + 16 * push - 3 * load);
  const shoulderX = reach + Math.sin(lean * rad) * 125;
  const shoulderY = hip - Math.cos(lean * rad) * 125;
  const glove = gloveArm(
    shoulderX + 74,
    shoulderY + Math.sin(lean * rad) * 74,
    (near + far) / 2,
    push,
    follow,
  );
  const shirt = at(reach, hip, 1, turn(lean, chest()));
  const head = at(
    reach - 24 + Math.sin(lean * rad) * 145 - 7 * follow - 2 * load,
    hip - 174 + 7 * push + 14 * follow + 3 * load,
    1,
    turn(-7 - 12 * push - 7 * follow, at(-37, -54, 0.91, mask(true))),
  );
  return (
    thigh(1, trail, hip) +
    thigh(-1, lead, hip) +
    sleeve(
      -1,
      shoulderX - 73,
      shoulderY - Math.sin(lean * rad) * 73,
      handX,
      handY,
    ) +
    glove.upper +
    shirt +
    trail.drawing +
    lead.drawing +
    glove.lower +
    head +
    stick(handX, handY, number(-42 - 42 * push - 14 * follow))
  );
}
