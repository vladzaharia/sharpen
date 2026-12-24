import { $, still } from "./dom.mjs";

// A skate held still while the ring runs along its blade: from the heel to the
// toe is one pass and back is the next. The ring always turns the same way, so
// the sparks always leave towards the heel. All of it is drawn from the time
// that went by, so that a pause holds every part of it.
const HEEL = 74;
const TOE = 420;
const RADIUS = 38;
/** Until the ring meets the steel, and until it has left it. */
export const LIFT = 140;
/** How far the ring stands off the steel at rest. */
const CLEAR = 13;
const SPARKS = 16;
const LIFE = 300;

/** The bottom edge, which is a little round. */
const edge = (x) => 300 - 0.00015 * (x - 245) ** 2;
/** A part of its own between 0 and 1 for each spark of each round. */
const chance = (n) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};
/** Where a spark is after the part `t` of its life, seen from the hub. */
const place = (n, t) => {
  const angle = 0.06 + chance(n) * 0.62;
  const far = (60 + chance(n + 0.5) * 70) * t;
  const x = -Math.cos(angle) * far;
  const y = Math.sin(angle) * far + 26 * t * t - RADIUS + 2;
  return `${x.toFixed(1)} ${y.toFixed(1)}`;
};

export function grinder(el) {
  const rig = $(".s-blade__rig", el);
  const wheel = $(".s-blade__ring", el);
  const cut = $(".s-blade__cut", el);
  const bright = $(".s-blade__bright", el);
  const spray = $(".s-blade__sparks", el);
  const sparks = Array.from({ length: SPARKS }, () =>
    spray.appendChild(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ),
  );
  let at = 0; // passes since the start: even is the heel, odd the toe
  let touch = 0; // 1 while the ring is on the steel
  let turned = 0;
  let clock = 0;
  let whole = true; // the first pass is behind it

  const draw = () => {
    const back = at % 2 > 1;
    const part = back ? 2 - (at % 2) : at % 2;
    const x = HEEL + (TOE - HEEL) * part;
    const y = edge(x) + RADIUS + (1 - touch) * CLEAR;
    rig.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
    wheel.setAttribute("transform", `rotate(${(-turned % 360).toFixed(1)})`);
    cut.setAttribute(
      "stroke-dasharray",
      whole ? "none" : `${(part * 1000).toFixed(1)} 2000`,
    );
    // Where the ring has just been, the steel is at its brightest.
    const long = touch * Math.min(150, (back ? 1 - part : part) * 1000);
    const from = part * 1000 - (back ? 0 : long);
    bright.setAttribute(
      "stroke-dasharray",
      `0 ${from.toFixed(1)} ${long.toFixed(1)} 2000`,
    );
    sparks.forEach((spark, i) => {
      const age = clock / LIFE + i / SPARKS;
      const t = age - Math.floor(age);
      const n = Math.floor(age) * SPARKS + i;
      spark.setAttribute(
        "d",
        touch < 1 ? "" : `M${place(n, Math.max(0, t - 0.16))}L${place(n, t)}`,
      );
      spark.setAttribute("stroke-width", (4.2 - 3.4 * t).toFixed(1));
    });
  };

  return {
    /** Before the first pass: the steel is dull. */
    start() {
      at = 0;
      touch = 0;
      whole = false;
      draw();
    },
    /** So many passes are done, and the ring stands off the steel. Where
        nothing may move, the picture shows it at work instead. */
    rest(passes) {
      at = still() ? 0.64 : passes % 2;
      touch = still() ? 1 : 0;
      whole = !still();
      draw();
    },
    /** `ms` more of the passes `left`, at `trip` for each; what is left. */
    step(ms, left, trip) {
      let rest = left;
      clock += ms;
      if (left > 0 && touch === 1) {
        const gone = Math.min(left, ms / trip);
        if (at < 1 && at + gone >= 1) whole = true;
        at += gone;
        rest = left - gone;
      }
      const lift = (rest > 0 ? ms : -ms) / LIFT;
      touch = Math.max(0, Math.min(1, touch + lift));
      if (rest > 0 || touch > 0) turned += ms * (0.2 + 0.4 * touch);
      draw();
      return rest;
    },
  };
}
