import { $, $$, move, root, say, still } from "../home/dom.mjs";

const EASE = "cubic-bezier(.2,.8,.2,1)";

/** A drawn play runs once and stays where it ends. */
const running = new WeakMap();
function run(ice) {
  if (!ice || still()) return;
  cancelAnimationFrame(running.get(ice));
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
  const start = performance.now();
  const frame = (time) => {
    const t = Math.min(1, Math.max(0, (time - start) / long));
    for (const [man, way] of men)
      man.setAttribute("transform", `translate(${at(way, t)})`);
    const [x, y] = at(ways.p, t);
    puck.setAttribute("cx", x);
    puck.setAttribute("cy", y);
    const past = own.slice(0, Math.floor(t * (own.length - 1)) + 1);
    done.setAttribute("d", `M${[...past, at(own, t)].join("L")}`);
    steps.forEach((step, i) => {
      step.toggleAttribute("data-on", t >= i * 0.32);
    });
    if (t < 1) running.set(ice, requestAnimationFrame(frame));
  };
  running.set(ice, requestAnimationFrame(frame));
}

/** Film loads when it is about to be seen, plays once and stops on the mistake. */
function load(film) {
  const video = $("video", film);
  if (video.dataset.poster) video.poster = video.dataset.poster;
  delete video.dataset.poster;
  if (still() || video.src) return;
  video.src = video.dataset.src;
  video.preload = "auto";
}
function play(film) {
  const video = $("video", film);
  load(film);
  if (!video.src) return;
  video.currentTime = 0;
  video.play().catch(() => film.removeAttribute("data-playing"));
}
for (const film of $$("[data-film]")) {
  const video = $("video", film);
  video.addEventListener("playing", () =>
    film.setAttribute("data-playing", ""),
  );
  for (const event of ["ended", "error"])
    video.addEventListener(event, () => film.removeAttribute("data-playing"));
  $("[data-again]", film).addEventListener("click", () => play(film));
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
      } else if (target.matches("[data-line]")) draw(target);
      else run($(".ice", target));
    }
  },
  { threshold: 0.55 },
);
const films = $$("[data-film]");
addEventListener("load", () => {
  for (const film of films) near.observe(film);
  for (const part of [...films, ...$$("[data-seen]"), ...$$("[data-line]")])
    seen.observe(part);
});

for (const choice of $$('[name="moment"]'))
  choice.addEventListener("change", () => {
    if (choice.value === "do") run($(".p-draw .ice"));
    else play($(".p-stage [data-film]"));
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
const place = (part) => {
  const at = line[Math.round((part / 100) * (line.length - 1))];
  me.setAttribute("transform", `translate(${at})`);
  scrub.style.setProperty("--at", `${part}%`);
};
scrub.addEventListener("input", () => place(Number(scrub.value)));
place(Number(scrub.value));
function draw() {
  if (still()) return;
  $(".ice__way", rink).animate(
    { strokeDasharray: ["0 100", "100 0"] },
    { duration: 1400, easing: EASE },
  );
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
  slide = puck.animate(
    { translate: ["0 0", `${wide * 1.05}px 0`] },
    { duration: 1500 + Math.random() * 1300, easing: "linear" },
  );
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
