/** Frames a layout change is followed for: long enough for a sheet or modal to settle, then it stops. */
export const BURST_FRAMES = 18;

export type FollowEnv = {
  raf: (callback: () => void) => number;
  caf: (frame: number) => void;
  resize: (callback: () => void) => {
    observe: (node: Element) => void;
    unobserve: (node: Element) => void;
    disconnect: () => void;
  };
  mutations: (callback: () => void) => { disconnect: () => void };
  /** Each source of change; `long` ones (layout or animation) are followed for a burst of frames. */
  triggers: { listen: (callback: () => void) => () => void; long: boolean }[];
};

/**
 * Measures on the next frame after each trigger and on no other frame, so a page that holds still
 * costs nothing. A scroll or resize measures once; a DOM, animation, font or image change keeps
 * measuring for a short burst, then stops.
 */
export function follow(measure: () => void, env: FollowEnv) {
  let frame = 0;
  let burst = 0;
  let stopped = false;
  const tick = () => {
    frame = 0;
    if (stopped) return;
    measure();
    if (burst > 0) {
      burst--;
      frame = env.raf(tick);
    }
  };
  const schedule = (long = false) => {
    if (stopped) return;
    if (long) burst = BURST_FRAMES;
    frame ||= env.raf(tick);
  };
  const resize = env.resize(() => schedule());
  const changes = env.mutations(() => schedule(true));
  const off = env.triggers.map((t) => t.listen(() => schedule(t.long)));
  return {
    schedule,
    observe: (node: Element) => resize.observe(node),
    unobserve: (node: Element) => resize.unobserve(node),
    stop() {
      stopped = true;
      env.caf(frame);
      resize.disconnect();
      changes.disconnect();
      for (const remove of off) remove();
    },
  };
}
