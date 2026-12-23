import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { drag, move } from "../../../packages/ui/src";
import { leftFrom } from "./return";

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

/** The plans of the day that was picked in the month rise into their place. */
export function useRise(root: RefObject<HTMLElement | null>, day: string) {
  const before = useRef(day);
  useLayoutEffect(() => {
    const from = before.current;
    before.current = day;
    // From the agenda the month itself is what moves.
    if (!day || !from || from === day) return;
    for (const [at, block] of blocks(root.current).entries())
      move(
        block,
        { translate: "0px 0px" },
        { from: { translate: "0px 60px" }, spring: "settle", delay: at * 40 },
      );
  }, [root, day]);
}

/** The day that opened stands in sight, under what comes before it. */
export function useInSight(
  root: RefObject<HTMLElement | null>,
  open: string | null,
) {
  // A reader who comes back is put where they were, not at the plan's head.
  const returned = useRef(leftFrom());
  useEffect(() => {
    if (open && open === returned.current) {
      returned.current = undefined;
      return;
    }
    const block = open && root.current?.querySelector('[data-form="open"]');
    if (!block) return;
    if (block.getBoundingClientRect().top > window.innerHeight * 0.3)
      block.scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  }, [root, open]);
}

/** Up and down go from day to day, left and right turn the week. */
export function dayKey(
  event: KeyboardEvent<HTMLElement>,
  turn: (way: 1 | -1) => void,
) {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const here = (event.target as Element).closest(".ui-strip__press");
  if (!here) return;
  const way = (
    { PageUp: -1, ArrowLeft: -1, PageDown: 1, ArrowRight: 1 } as const
  )[event.key as "PageUp"];
  const all = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(".ui-strip__press"),
  ];
  const at = all.indexOf(here as HTMLElement);
  const to = {
    ArrowUp: at - 1,
    ArrowDown: at + 1,
    Home: 0,
    End: all.length - 1,
  }[event.key];
  if (way === undefined && to === undefined) return;
  event.preventDefault();
  if (way) turn(way);
  else if (to !== undefined) all[to]?.focus();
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
