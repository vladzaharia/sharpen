// Every demo has one owner for autoplay, replay, pause, and motion preference.
// A play can own several consecutive clocks (e.g. a puck drop and a goal).
type Stop = (() => void) & { setPaused?: (paused: boolean) => void };
type Play = () => Stop | undefined;
type Scene = {
  run: Play;
  prime?: () => void;
  settle?: () => void;
  opening?: boolean;
  canStart?: () => boolean;
  threshold?: number;
};
export const motion = matchMedia("(prefers-reduced-motion: reduce)");

export function transport(
  root: HTMLElement,
  button: HTMLButtonElement | null,
  scene: Scene,
) {
  const pause =
    button?.parentElement?.querySelector<HTMLButtonElement>("[data-pause]");
  const threshold = scene.threshold ?? 0.29;
  let waiting = false;
  let visible = true;
  let held = false;
  let playing = false;
  let stop: Stop | undefined;
  let tracks: Animation[] = [];
  let generation = 0;

  const synchronize = () => {
    if (pause) {
      const label = `${held ? "Resume" : "Pause"} ${pause.dataset.pause}`;
      pause.disabled = !playing;
      pause.setAttribute("aria-label", label);
      pause.title = label;
      pause.toggleAttribute("data-resume", held);
    }
    if (!playing) return;
    const paused = held || !visible || document.hidden;
    if (stop?.setPaused) stop.setPaused(paused);
    else
      for (const track of tracks) {
        if (paused && track.playState === "running") track.pause();
        else if (!paused && track.playState === "paused") track.play();
      }
  };
  const finish = () => {
    playing = false;
    held = false;
    tracks = [];
    synchronize();
  };
  const reset = () => {
    generation++;
    waiting = false;
    finish();
    stop?.();
    stop = undefined;
    delete root.dataset.started;
    scene.settle?.();
  };
  const start = () => {
    reset();
    if (motion.matches) return;
    const id = generation;
    playing = true;
    root.dataset.started = "true";
    stop = scene.run();
    // Custom players report icefinish after their last stage. CSS scenes
    // and the setup demo use their actual timelines, including all delays.
    if (!stop?.setPaused) {
      tracks = root
        .getAnimations({ subtree: true })
        .filter((a) => a.playState !== "finished");
      void Promise.allSettled(tracks.map((a) => a.finished)).then(() => {
        if (generation === id) finish();
      });
    }
    synchronize();
  };
  const view =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            const entry = entries.at(-1);
            if (!entry) return;
            visible = entry.isIntersecting;
            if (
              visible &&
              waiting &&
              entry.intersectionRatio + 0.001 >= threshold
            )
              start();
            else synchronize();
          },
          { threshold: [0, threshold] },
        )
      : null;

  const prepare = () => {
    reset();
    if (button) button.disabled = motion.matches;
    if (motion.matches || scene.canStart?.() === false) return;
    if (scene.opening || !view) start();
    else {
      waiting = true;
      scene.prime?.();
      // Observing anew also produces an entry if a user enables motion
      // with this scene already in the middle of the viewport.
      view.unobserve(root);
      view.observe(root);
    }
  };
  root.addEventListener("icefinish", finish);
  view?.observe(root);
  document.addEventListener("visibilitychange", synchronize);
  motion.addEventListener("change", prepare);
  button?.addEventListener("click", start);
  pause?.addEventListener("click", () => {
    held = !held;
    synchronize();
  });
  prepare();
  return { start, reset };
}
