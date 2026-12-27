import { $, still } from "./dom.mjs";
import { icon } from "./parts.mjs";

// What moves by itself. A scene plays once when it comes into view and gives
// way to a press at once. `reset` is the first frame and `end` the last one,
// which is also the still one; `at` holds what happens when, and `tick` draws
// frame by frame over `long`. Its small row pauses, plays and replays it.
// Before it plays its first frame stands, so nothing leaves to come in again.
const scenes = new Map();
const NAMES = {
  bench: "the bench",
  week: "the week",
  phone: "the reminder",
  bin: "quiet hours",
  locker: "the way in",
  board: "the change",
  net: "the goalie alert",
  faceoff: "puck drop",
  zam: "the resurfacer",
  sharpener: "the ring",
  setup: "the setup",
};
/** Opened at a part of the page, only what comes into view later plays. */
let quiet = !!location.hash;
export const loud = () => {
  quiet = false;
  for (const s of scenes.values()) s.ready();
};
/* The page opened without its sweaters: that ends with the first scene, and by
   itself where the script is slow (build.mjs). */
const opening = () => "opening" in document.documentElement.dataset;
/** Whether a reader sees the scene's picture now. */
const shown = (el) => {
  const box = ($(".h-pic", el) ?? el).getBoundingClientRect();
  return (
    box.bottom > 0 &&
    box.top < innerHeight &&
    box.right > 0 &&
    box.left < innerWidth
  );
};
/** Ends what is running and what stands above the part that was gone to. */
export const settle = () => {
  const to = document.getElementById(location.hash.slice(1));
  const above = (el) =>
    to &&
    !el.contains(to) &&
    to.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING;
  for (const s of scenes.values())
    if (s.state === "on" || above(s.el)) s.finish();
};

class Scene {
  constructor(el, { at = [], reset, end, tick = null, long = 0 }) {
    Object.assign(this, {
      el,
      at,
      reset,
      end,
      tick,
      long: Math.max(long, (at.at(-1)?.[0] ?? 0) + 500),
      t: 0,
      next: 0,
      state: "over",
      seen: false,
    });
    const name = NAMES[el.dataset.scene];
    this.row = $(".moves", el);
    this.name = name;
    $(".moves__hold", this.row).addEventListener("click", () =>
      this.state === "on" ? this.hold() : this.go(),
    );
    $(".moves__again", this.row).addEventListener("click", () => this.play());
    this.paint();
  }
  paint() {
    const hold = $(".moves__hold", this.row),
      again = $(".moves__again", this.row);
    const had = this.row.contains(document.activeElement);
    hold.hidden = this.state === "over";
    again.hidden = this.state === "on" || (this.state === "held" && !this.seen);
    hold.setAttribute(
      "aria-label",
      `${this.state === "on" ? "Pause" : "Play"} ${this.name}`,
    );
    hold.innerHTML = icon(this.state === "on" ? "pause" : "play");
    this.el.dataset.moving = this.state;
    const now = document.activeElement; // a button that goes away hands the focus to the one that took its place
    if (had && (now === document.body || now?.hidden))
      (hold.hidden ? again : hold).focus({ preventScroll: true });
  }
  /* The first frame, at once: nothing changes over to it. */
  first() {
    this.reset?.();
    this.t = this.next = 0;
    void this.el.offsetWidth;
    for (const a of this.el.getAnimations({ subtree: true }))
      if (!(a instanceof CSSAnimation)) a.finish();
  }
  /* Waits at its first frame, unless a reader has the last one before them. */
  ready() {
    if (this.seen || this.state === "held") return;
    if (shown(this.el) && !(this.el.dataset.scene === "bench" && opening())) {
      this.seen = true;
      return;
    }
    this.first();
    this.state = "on";
    this.hold();
  }
  play() {
    if (still()) return this.finish();
    this.seen = true;
    this.first();
    this.go();
  }
  go() {
    this.away = false;
    this.state = "on";
    for (const a of this.el.getAnimations({ subtree: true }))
      if (a.playState === "paused" && a.held) {
        a.play();
        a.held = false;
      }
    this.paint();
    let was = performance.now();
    cancelAnimationFrame(this.frame);
    const step = (now) => {
      if (this.state !== "on") return;
      this.t += Math.min(80, now - was); // a tab that slept does not jump
      was = now;
      while (this.next < this.at.length && this.at[this.next][0] <= this.t)
        this.at[this.next++][1]();
      this.tick?.(Math.min(this.t, this.long));
      if (this.t >= this.long) {
        this.state = "over";
        this.paint();
        return;
      }
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  hold() {
    if (this.state !== "on") return;
    this.away = false;
    this.state = "held";
    cancelAnimationFrame(this.frame);
    for (const a of this.el.getAnimations({ subtree: true }))
      if (
        a.playState === "running" &&
        !(a.timeline instanceof (window.ScrollTimeline ?? class {}))
      ) {
        a.pause();
        a.held = true;
      }
    this.paint();
  }
  /* A press on the demo: the scene gives way at once, with everything where it
     ends, and one that has not begun yet no longer does. */
  yield() {
    this.seen = true;
    if (this.state !== "over") this.finish();
  }
  finish() {
    cancelAnimationFrame(this.frame);
    this.seen = true;
    this.state = "over";
    this.end?.();
    this.paint();
  }
}

const eye = new IntersectionObserver(
  (list) => {
    for (const e of list) {
      const s = scenes.get(e.target.dataset.scene);
      if (!s) continue;
      s.inside = e.isIntersecting;
      if (e.isIntersecting && !s.seen && !document.hidden && !quiet) s.play();
      else if (!e.isIntersecting && s.state === "on") {
        s.hold();
        s.away = true; // only this pause ends by itself
      } else if (e.isIntersecting && s.state === "held" && s.away) s.go();
    }
  },
  // From the sides too: the parts of a row wait until they are swiped to.
  { rootMargin: "-22% -20%" },
);

export const scene = (name, how) => {
  const el = $(`[data-scene="${name}"]`);
  const s = new Scene(el, how);
  scenes.set(name, s);
  if (still()) s.seen = true;
  else {
    if (!quiet) s.ready();
    eye.observe(el);
  }
  if (name === "bench") delete document.documentElement.dataset.opening;
  return s;
};
// Opened in a tab behind another one: it begins when the tab is looked at.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || quiet) return;
  for (const s of scenes.values()) if (s.inside && !s.seen) s.play();
});
// Paper gets the last frame.
addEventListener("beforeprint", () => {
  for (const s of scenes.values()) if (s.state !== "over") s.finish();
});
