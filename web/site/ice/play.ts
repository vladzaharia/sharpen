import { skating } from "../skating.mjs";
import { ink } from "./ink";

const actors = skating(ink);

// A whole play has one clock. Pause every active limb, pass and camera move
// together when the rink leaves the viewport or the tab goes into the background.
export function play(root: HTMLElement, rush: boolean) {
  let active: Animation[] = [];
  let visible = true;
  let stopped = false;
  const sync = () => {
    for (const motion of active) {
      if (motion.playState === "finished" || motion.playState === "idle")
        continue;
      if (!document.hidden && visible) motion.play();
      else motion.pause();
    }
  };
  const observer = new IntersectionObserver((entries) => {
    visible = !!entries.at(-1)?.isIntersecting;
    sync();
  });
  observer.observe(root);
  document.addEventListener("visibilitychange", sync);
  function disconnect() {
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
  }
  let tracking: ResizeObserver | undefined;
  const reset = () => {
    tracking?.disconnect();
    stopped = true;
    disconnect();
    for (const a of root.getAnimations({ subtree: true })) a.cancel();
    root.querySelector("#play,.pack")?.replaceChildren();
    root.querySelector(".crossing svg")?.removeAttribute("viewBox");
    root
      .querySelector(".benchview")
      ?.setAttribute("preserveAspectRatio", "xMaxYMax slice");
    root.classList.remove("moving");
    delete root.dataset.stage;
  };
  function stage(name: string, animations: Animation[]) {
    root.dataset.stage = name;
    active = animations;
    sync();
  }
  function after(motions: Animation[], run: () => void) {
    const first = motions[0];
    if (!first) throw new Error("A play needs at least one movement");
    first.addEventListener(
      "finish",
      () => {
        if (!stopped) run();
      },
      { once: true },
    );
  }
  root.classList.add("moving");
  if (rush) {
    const strip = root.querySelector(".pack");
    strip?.removeAttribute("visibility");
    const crossing = actors.crossing(root, true).crossOn();
    stage("skating", crossing);
    after(crossing, () => {
      root.dataset.stage = "crossed";
      disconnect();
    });
    return reset;
  }
  const { bench, legs, cycle, introSet, figures, thePuck, reframe } =
    actors.game(root, true)();
  bench.setAttribute("preserveAspectRatio", "xMidYMax slice");
  tracking = new ResizeObserver(reframe);
  tracking.observe(bench);
  for (const a of [...cycle, ...legs, ...introSet]) {
    a.pause();
    a.currentTime = 0;
    a.playbackRate = 1.37;
  }
  const light: Animation[] = [];
  for (const lamp of bench.querySelectorAll<SVGElement>(".bank-on")) {
    light.push(
      lamp.animate(
        [
          { opacity: 0 },
          { opacity: 1, offset: 0.3 },
          { opacity: 0.23, offset: 0.47 },
          { opacity: 1 },
        ],
        {
          duration: 185,
          delay: 100 + Number(lamp.style.getPropertyValue("--b")) * 193,
          fill: "backwards",
        },
      ),
    );
  }
  const sheet = bench.querySelector(".sheetlit");
  if (!sheet) throw new Error("Missing ice sheet");
  light.unshift(
    sheet.animate(
      [{ opacity: 0.04 }, { opacity: 0.42 }, { opacity: 0.85 }, { opacity: 1 }],
      {
        duration: 610,
        delay: 338,
        // The underlying drawing is fully lit. Keeping the stepped effect
        // after it ends can leave WebKit on the penultimate lighting cue.
        fill: "backwards",
        easing: "steps(5,end)",
      },
    ),
  );
  stage("light", light);
  after(light, () => stage("opening", [...light, ...legs, ...introSet]));
  after(introSet, () => {
    for (const g of [...Object.values(figures), thePuck]) g.style.opacity = "";
    for (const a of introSet) a.cancel();
    stage("game", [...light, ...legs, ...cycle]);
  });
  after(cycle, () => {
    for (const a of legs) a.cancel();
    for (const a of cycle) a.finish();
    root.dataset.stage = "goal";
    disconnect();
  });
  return reset;
}
