import { flushSync } from "react-dom";

type Move = {
  back: boolean;
  run?: Animation;
  turn(): void;
};

const EASE = "cubic-bezier(0.45, 0.05, 0.2, 1)";
/** On the page while the pictures cross. */
const NAME = "hone-answer--cut";
let moving: Move | undefined;

/** One leaning edge crosses the block, and behind it stands the new side:
 * in from the right to what to do, and back the way it came. Pressed again on
 * the way, it turns round where it is. */
export function cross(
  block: Element,
  into: boolean,
  change: () => void,
  /** Puts back the old side after it turned round. */
  undo: () => void,
  still: boolean,
) {
  const page = document.documentElement;
  if (still || document.hidden || !document.startViewTransition) {
    flushSync(change);
    return;
  }
  const box = block.getBoundingClientRect();
  const tan = Number.parseFloat(
    getComputedStyle(block).getPropertyValue("--tan"),
  );
  const lean = innerHeight * (tan || 0);
  const from = Math.min(innerWidth, box.right);
  const to = Math.max(0, box.left) - lean;
  const shape = (x: number) =>
    into
      ? `polygon(${x + lean}px 0, 300% 0, 300% 100%, ${x}px 100%)`
      : `polygon(-200% 0, ${x + lean}px 0, ${x}px 100%, -200% 100%)`;
  page.classList.add(NAME);
  const view = document.startViewTransition(() => flushSync(change));
  const move: Move = {
    back: false,
    turn() {
      move.back = !move.back;
      if (move.run) reverse(move.run);
    },
  };
  const reverse = (run: Animation) => {
    run.reverse();
    run.onfinish = () => {
      run.onfinish = null;
      if (moving !== move || !move.back) return;
      // The old picture lies on top. Change under it, then take it away.
      flushSync(undo);
      view.skipTransition();
    };
  };
  moving = move;
  view.ready.then(
    () => {
      move.run = page.animate(
        { clipPath: (into ? [from, to] : [to, from]).map(shape) },
        {
          duration: 480,
          easing: EASE,
          fill: "both",
          pseudoElement: "::view-transition-new(root)",
        },
      );
      if (move.back) reverse(move.run);
    },
    () => {},
  );
  const done = () => {
    if (moving !== move) return;
    moving = undefined;
    page.classList.remove(NAME);
    if (move.back && !move.run) flushSync(undo);
  };
  view.finished.then(done, done);
}

/** The move that is on its way, if there is one. */
export const crossing = () => moving;
