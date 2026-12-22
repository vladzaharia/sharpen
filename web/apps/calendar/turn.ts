import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { drag, move } from "../../../packages/ui/src";

const blocks = (root: Element | null) =>
  [...(root?.querySelectorAll<HTMLElement>(".ui-stack__block") ?? [])].filter(
    (block) => !block.matches("[data-gone],[data-floor]"),
  );

/** A way along the cut: the further to the right, the higher. */
function along(element: Element, way: number) {
  const lean = Number.parseFloat(
    getComputedStyle(element).getPropertyValue("--tan"),
  );
  return `${way}px ${-way * (Number.isFinite(lean) ? lean : 0)}px`;
}

/** The days come in from the side they lie on, one after the other. */
export function useTurn(
  root: RefObject<HTMLElement | null>,
  /** What is drawn: the first day of the week. */
  day: string,
  ready: boolean,
) {
  const before = useRef(day);
  useLayoutEffect(() => {
    const element = root.current;
    if (!ready || !element || before.current === day) return;
    const way = (day > before.current ? 1 : -1) * element.clientWidth;
    before.current = day;
    for (const [at, block] of blocks(element).entries())
      move(
        block,
        { translate: "0px 0px" },
        { from: { translate: along(block, way) }, ms: 420, delay: at * 38 },
      );
  }, [root, day, ready]);
}

/** A finger pulls the days along. Let go far enough, the week turns. */
export function useSwipe(
  root: RefObject<HTMLElement | null>,
  turn: (way: 1 | -1) => void,
) {
  const latest = useRef(turn);
  useEffect(() => {
    latest.current = turn;
  });
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const place = (way: number) => {
      for (const [at, block] of blocks(element).entries())
        block.style.translate = way
          ? along(block, way * Math.max(0.6, 1 - at * 0.05))
          : "";
    };
    return drag(element, {
      axis: "x",
      // An open day has controls of its own that are pulled sideways.
      start: (down) =>
        down.pointerType !== "mouse" &&
        !(down.target as Element).closest(
          '[data-form="open"] .ui-stack__body,input,[role="radiogroup"]',
        ),
      move: place,
      end: (way) => {
        const far = Math.min(110, element.clientWidth / 4);
        const from = blocks(element).map((block) => block.style.translate);
        place(0);
        if (Math.abs(way) >= far) latest.current(way < 0 ? 1 : -1);
        else if (way)
          for (const [at, block] of blocks(element).entries())
            move(
              block,
              { translate: "0px 0px" },
              { from: { translate: from[at] }, ms: 260 },
            );
      },
    });
  }, [root]);
}
