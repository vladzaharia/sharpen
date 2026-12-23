import { $, $$, move, root, say, still } from "../home/dom.mjs";

const EASE = "cubic-bezier(.2,.8,.2,1)";

/** A drawn play runs once and stays where it ends. */
const running = new WeakMap();
/** How to draw a play at any moment of it, from 0 to 1. */
function player(ice) {
  const ways = JSON.parse(ice.dataset.ways);
  const long = Math.min(4.6, Number(ice.dataset.seconds)) * 1000;
  const men = $$("[data-id]", ice).map((man) => [man, ways[man.dataset.id]]);
  const puck = $(".ice__puck", ice);
  const done = $(".ice__done", ice);
  const own = ways[ice.dataset.focus];
  const steps = $$(".p-steps li", ice.parentElement);
  const at = (way, t) => {
    const place = t * (way.length - 1);
    const i = Math.min(Math.floor(place), way.length - 2);
    return [0, 1].map(
      (k) => way[i][k] + (way[i + 1][k] - way[i][k]) * (place - i),
    );
  };
  const pose = (t) => {
    for (const [man, way] of men)
      man.setAttribute("transform", `translate(${at(way, t)})`);
    const [x, y] = at(ways.p, t);
    puck.setAttribute("cx", x);
    puck.setAttribute("cy", y);
    const past = own.slice(0, Math.floor(t * (own.length - 1)) + 1);
    done.setAttribute("d", `M${[...past, at(own, t)].join("L")}`);
  };
  return { pose, long, steps };
}
function run(ice) {
  if (!ice || still()) return;
  cancelAnimationFrame(running.get(ice));
  const { pose, long, steps } = player(ice);
  const start = performance.now();
  const frame = (time) => {
    const t = Math.min(1, Math.max(0, (time - start) / long));
    pose(t);
    steps.forEach((step, i) => {
      step.toggleAttribute("data-on", t >= i * 0.32);
    });
    if (t < 1) running.set(ice, requestAnimationFrame(frame));
  };
  running.set(ice, requestAnimationFrame(frame));
}

/** Film loads when it is about to be seen, plays once and stops on the mistake. */
function load(film, asked) {
  const video = $("video", film);
  if (video.dataset.poster) video.poster = video.dataset.poster;
  delete video.dataset.poster;
  // With reduced motion, only a press fetches film.
  if (video.src || (still() && !asked)) return;
  video.src = video.dataset.src;
  video.preload = "auto";
}
function play(film) {
  const video = $("video", film);
  load(film, true);
  video.currentTime = 0;
  video.play().catch(() => film.removeAttribute("data-playing"));
}
/** The picture stands until the first frame is there, and comes back after. */
function watch(film) {
  const video = $("video", film);
  video.addEventListener("playing", () =>
    film.setAttribute("data-playing", ""),
  );
  for (const event of ["ended", "error", "emptied"])
    video.addEventListener(event, () => film.removeAttribute("data-playing"));
}
for (const film of $$("[data-film]")) {
  watch(film);
  const again = $("[data-again]", film);
  $("video", film).addEventListener("playing", () => {
    $("span", again).textContent = "Play again";
  });
  again.addEventListener("click", () => play(film));
}

/** One play in three clips, end to end: each hands over to the next, whichever was
 * pressed first. A press on the one that runs holds it. */
const reel = $(".p-clips");
const clips = $$("label", reel);
const watched = $("[data-watched]", reel);
/** The clip that runs or is held. */
let current = null;
let filling = 0;
function fill() {
  const { currentTime, duration, paused } = $("video", current);
  const share =
    (clips.indexOf(current) + currentTime / (duration || 1)) / clips.length;
  watched.style.setProperty("--seen", `${share * 100}%`);
  if (!paused) filling = requestAnimationFrame(fill);
}
function follow(clip) {
  if (current && current !== clip) $("video", current).pause();
  current = clip;
  $("input", clip).checked = true;
  play(clip);
}
for (const [i, clip] of clips.entries()) {
  const video = $("video", clip);
  video.addEventListener("playing", () => {
    // What has run keeps its last frame, what comes next goes back to its first.
    for (const later of clips.slice(i + 1))
      later.removeAttribute("data-playing");
    clip.setAttribute("data-playing", "");
    cancelAnimationFrame(filling);
    fill();
  });
  video.addEventListener("ended", () => {
    if (clips[i + 1]) follow(clips[i + 1]);
  });
  for (const event of ["error", "emptied"])
    video.addEventListener(event, () => clip.removeAttribute("data-playing"));
  $("input", clip).addEventListener("click", () => {
    if (clip !== current || video.ended) follow(clip);
    else if (video.paused) video.play();
    else video.pause();
  });
}
const near = new IntersectionObserver(
  (seen) => {
    for (const { isIntersecting, target } of seen)
      if (isIntersecting) {
        near.unobserve(target);
        load(target);
      }
  },
  { rootMargin: "400px" },
);
const seen = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      if (target.matches("[data-film]")) {
        if (!still()) play(target);
      } else if (target === reel) {
        if (!still() && !current) follow(clips[0]);
      } else if (target.matches("[data-line]")) draw(target);
      else run($(".ice", target));
    }
  },
  { threshold: 0.55 },
);
const films = $$("[data-film]");
addEventListener("load", () => {
  for (const film of [...films, ...clips]) near.observe(film);
  for (const part of [
    ...films,
    reel,
    ...$$("[data-seen]"),
    ...$$("[data-line]"),
  ])
    seen.observe(part);
});

for (const choice of $$('[name="moment"]'))
  choice.addEventListener("change", () => {
    if (choice.value === "do") run($(".p-draw .ice"));
    else if (!still()) play($(".p-stage [data-film]"));
  });
for (const choice of $$('[name="scout"]'))
  choice.addEventListener("change", () =>
    run($(`.p-scout [data-when="${choice.value}"]`)),
  );

/** The skate line follows the hand. */
const rink = $("[data-line]");
const line = JSON.parse(rink.dataset.line);
const me = $("[data-me]", rink);
const scrub = $("[data-scrub]");
/** Where on the ice, in words, for somebody who hears the slider. */
const whereIs = ([x]) => {
  if (x > 100) return "On his own side of center";
  if (x > 75) return "Past center";
  return x >= 55 ? "Over the blue line" : "In the far corner";
};
const place = (part) => {
  const at = line[Math.round((part / 100) * (line.length - 1))];
  me.setAttribute("transform", `translate(${at})`);
  scrub.setAttribute("aria-valuetext", whereIs(at));
};
scrub.addEventListener("input", () => place(Number(scrub.value)));
place(Number(scrub.value));
const way = $(".ice__way", rink);
function draw() {
  if (still()) return;
  way.style.strokeDasharray = "";
  way.animate(
    { strokeDasharray: ["0 100", "100 0"] },
    { duration: 1400, easing: EASE },
  );
}

// What will be drawn starts undrawn, so nothing is seen whole and then taken back.
if (!still()) {
  way.style.strokeDasharray = "0 100";
  for (const part of $$("[data-seen]")) player($(".ice", part)).pose(0);
}

/** Five entries. The skater goes once the puck is over the line. */
const toy = $("[data-toy]");
const go = $("[data-go]", toy);
const lamps = $$(".p-lamps li", toy);
const lane = $(".p-lane", toy);
const puck = $(".p-lane__puck", toy);
const skater = $("s-sweater", toy);
let turn = 0;
let good = 0;
let slide = null;
/** The slide that holds the puck where it was last judged. */
let held = null;
/** Where the puck starts and where the line is, as shares of the width. */
const FROM = 0.1;
const LINE = 0.56;
function send() {
  if (turn === lamps.length) {
    turn = 0;
    good = 0;
    for (const lamp of lamps) {
      lamp.removeAttribute("data-is");
      lamp.setAttribute("aria-label", "Not skated");
    }
  }
  const wide = lane.clientWidth;
  held?.cancel();
  slide = puck.animate(
    { translate: ["0 0", `${wide * 1.05}px 0`] },
    {
      duration: 1500 + Math.random() * 1300,
      // With reduced motion the puck steps across instead of sliding.
      easing: still() ? "steps(10, end)" : "linear",
      fill: "forwards",
    },
  );
  held = slide;
  slide.finished.then(
    () => slide && settle(),
    () => {},
  );
  go.textContent = "Go";
}
function settle() {
  const part = slide.effect.getComputedTiming().progress ?? 1;
  const over = FROM + part * 1.05 >= LINE;
  const late = FROM + part * 1.05 > 0.92;
  const lamp = lamps[turn];
  const word = !over ? "Early" : late ? "Late" : "On time";
  slide.pause();
  slide = null;
  if (over && !late) good += 1;
  turn += 1;
  lamp.dataset.is = over && !late ? "good" : "bad";
  lamp.setAttribute("aria-label", word);
  move(lamp, { scale: [0.4, 1] }, { duration: 260 });
  move(
    skater,
    { translate: ["0 0", `${lane.clientWidth * 0.3}px 0`, "0 0"] },
    { duration: 900 },
  );
  const last = turn === lamps.length;
  say(
    "toy-say",
    last
      ? `${good} of 5 on time. ${good > 3 ? "Take it to the ice." : "One more set."}`
      : word,
  );
  go.textContent = last ? "Start over" : "Send the puck";
}
go.addEventListener("click", () => (slide ? settle() : send()));
// Safari drops :focus-visible when an arrow key moves between two radios.
addEventListener("pointerdown", () => root.setAttribute("data-pointer", ""));
addEventListener("keydown", () => root.removeAttribute("data-pointer"));
