import {
  type Motion,
  prefersReducedMotion,
  volumeOf,
  whileSeen,
} from "../../packages/ui/src/motion";
import { SLOPE } from "../../packages/ui/src/tokens";

/** What a special theme moves for: when it is put on, for somebody who is in,
 * a goal, a win, and a line change. */
export type Occasion = "on" | "in" | "goal" | "win" | "change";

/** The longest each may last, in milliseconds. */
export const LONGEST: Record<Occasion, number> = {
  on: 2000,
  in: 900,
  goal: 1100,
  win: 1800,
  change: 320,
};
const POSE = 1400;
const HURRY = 160;

export type Tools = {
  /** The page, and what one pixel to the right climbs. */
  width: number;
  height: number;
  tan: number;
  /** What it is for, as it stands on the page. */
  from: { x: number; y: number; width: number; height: number };
  /** How high the middle of a piece that crosses the page stands: on what it is
   * for, between two shares of the page. Along the lower edge of the field for
   * a thing that stays whole. */
  middle(least: number, most: number): number;
  wide: boolean;
  /** Half the pieces, on a page somebody works with. */
  working: boolean;
  settle: string;
  // Somebody typed `club` and `final`: they go into textContent, never into a string for `draw()`.
  /** The club whose evening this is, as the page names it. Empty without one. */
  club: string;
  /** How a game that was won ended, "Won 5–3". Empty without a score. */
  final: string;
  /** Adds a piece. Its styles are set here: no page allows a style attribute. */
  part(style: Partial<CSSStyleDeclaration>, inside?: Element): HTMLElement;
  /** A drawing, from markup of the theme's own. */
  draw(svg: string, inside?: Element): SVGSVGElement;
  play(
    piece: Element,
    frames: Keyframe[],
    timing: KeyframeAnimationOptions,
  ): void;
};
export type Moves = Record<Occasion, (tools: Tools) => void> & {
  /** Where each stands still for somebody who wants no motion. */
  pose: Partial<Record<Occasion, number>>;
};

const still = (): Motion => ({ finished: Promise.resolve(), stop() {} });
let playing: { occasion: Occasion; stop(): void } | undefined;

function springOf(name: string) {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value && CSS.supports("transition-timing-function", value)
    ? value
    : "cubic-bezier(.2,.8,.2,1)";
}

function raise() {
  const stage = document.createElement("div");
  stage.ariaHidden = "true";
  stage.dataset.stage = "";
  stage.popover = "manual";
  Object.assign(stage.style, {
    position: "fixed",
    inset: "0",
    inlineSize: "100%",
    blockSize: "100%",
    maxInlineSize: "none",
    maxBlockSize: "none",
    margin: "0",
    padding: "0",
    border: "0",
    overflow: "clip",
    background: "none",
    pointerEvents: "none",
    contain: "strict",
  });
  document.body.appendChild(stage);
  // Over a modal too. It takes neither the focus nor a press.
  stage.showPopover?.();
  return stage;
}

const tan = Math.tan((SLOPE * Math.PI) / 180);

/** The page without the strip that `row` stands in, which climbs with the cut
 * from one side to the other. */
function around(row: Element, width: number, height: number) {
  let top = Number.POSITIVE_INFINITY;
  let foot = Number.NEGATIVE_INFINITY;
  for (const part of row.children) {
    const box = part.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    top = Math.min(top, box.top + box.right * tan);
    foot = Math.max(foot, box.bottom + box.left * tan + 8);
  }
  if (top >= foot) return "";
  const at = (x: number, y: number) =>
    `${x.toFixed(1)} ${(y - x * tan).toFixed(1)}`;
  return `path(evenodd,"M0 0H${width}V${height}H0zM${at(0, top)}L${at(width, top)}L${at(width, foot)}L${at(0, foot)}z")`;
}

/** Plays one move over the page, once the press before it has been painted.
 * It takes no press and holds nothing up; the next press or key hurries it out. */
export function perform(
  moves: Moves,
  occasion: Occasion,
  element: Element = document.documentElement,
  box: DOMRect = element.getBoundingClientRect(),
): Motion {
  const calm = volumeOf(element) === "calm";
  const reduced = prefersReducedMotion();
  if (document.hidden || (calm && occasion !== "on")) return still();
  if (reduced && (occasion === "in" || occasion === "change")) return still();
  // A line change is the least of them: it never cuts another short.
  if (playing && occasion === "change") return still();
  playing?.stop();

  let stage: HTMLElement | undefined;
  let timer: number | undefined;
  let frame = 0;
  let done = () => {};
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  const events = ["pointerdown", "keydown"] as const;
  let hurried = false;
  const hurry = () => {
    if (!stage || reduced) return end();
    // Once: a held key repeats, and would put the end off for ever.
    if (hurried) return;
    hurried = true;
    for (const animation of stage.getAnimations({ subtree: true }))
      animation.playbackRate = 4;
    window.clearTimeout(timer);
    timer = window.setTimeout(end, HURRY);
  };
  function end() {
    if (playing !== own) return;
    playing = undefined;
    unwatch();
    for (const name of events) removeEventListener(name, hurry, true);
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    stage?.remove();
    done();
  }
  const own = { occasion, stop: end };
  playing = own;
  const unwatch = whileSeen(end);

  const begin = () => {
    const root = raise();
    stage = root;
    const { innerWidth: width, innerHeight: height } = window;
    const animations: Animation[] = [];
    const whole = element.closest("[data-whole]");
    const field = whole?.closest(".ui-band")?.getBoundingClientRect();
    if (whole) root.style.clipPath = around(whole, width, height);
    moves[occasion]({
      width,
      height,
      tan,
      from: { x: box.x, y: box.y, width: box.width, height: box.height },
      middle: (least, most) =>
        field
          ? Math.min(height, field.bottom - (width / 2 - field.left) * tan)
          : Math.min(
              height * most,
              Math.max(height * least, box.y + box.height / 2),
            ),
      wide: width >= 768,
      working: volumeOf(element) === "working",
      settle: springOf("--spring-settle"),
      club:
        element
          .closest("[data-club-name]")
          ?.getAttribute("data-club-name")
          ?.trim() ?? "",
      final:
        element.closest("[data-final]")?.getAttribute("data-final")?.trim() ??
        "",
      part(style, inside = root) {
        const piece = document.createElement("i");
        Object.assign(piece.style, { position: "absolute", ...style });
        inside.appendChild(piece);
        return piece;
      },
      draw(svg, inside = root) {
        inside.insertAdjacentHTML("beforeend", svg);
        const drawing = inside.lastElementChild as SVGSVGElement;
        Object.assign(drawing.style, {
          position: "absolute",
          display: "block",
          overflow: "visible",
        });
        return drawing;
      },
      play(piece, frames, timing) {
        animations.push(
          piece.animate(frames, {
            duration: 300,
            easing: "cubic-bezier(.2,.8,.2,1)",
            fill: "both",
            ...timing,
          }),
        );
      },
    });
    const last = Math.min(
      LONGEST[occasion],
      Math.max(
        0,
        ...animations.map(({ effect }) =>
          Number(effect?.getComputedTiming().endTime ?? 0),
        ),
      ),
    );
    if (reduced)
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = moves.pose[occasion] ?? LONGEST[occasion] / 2;
      }
    timer = window.setTimeout(end, reduced ? POSE : last);
    for (const name of events) addEventListener(name, hurry, true);
  };
  // The first frame paints the press; what it changed is on the page then.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(begin);
  });
  return { finished, stop: end };
}
