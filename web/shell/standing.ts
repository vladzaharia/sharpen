import { useRouter } from "@tanstack/react-router";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ShellHistory } from "./history";
import { findPressed, type Pressed, pressedOn } from "./stage";

// What the frame of an app and the frame of the pages outside one both do with a page.

/** The focus and the words of a page that takes the place of another. */
export function useArrivals(
  root: RefObject<HTMLElement | null>,
  main: RefObject<HTMLElement | null>,
  hush: () => void,
  say: (title: string) => void,
) {
  const router = useRouter();
  const pressed = usePressed();
  const awaited = useRef<() => void>(undefined);
  useEffect(() => () => awaited.current?.(), []);
  const count = useRef(0);
  const stood = useRef<string>(undefined);
  const [kept] = useState(() => ({
    press(target: EventTarget | null) {
      const last = pressedOn(target);
      if (last) pressed.keep(router.state.location.publicHref, last);
    },
    arrive(title: string, heading: HTMLElement | null) {
      hush();
      const address = router.state.location.publicHref;
      const before = stood.current;
      const again = before === address;
      stood.current = address;
      // The first page of all takes nothing: the browser reads it from its start.
      if (!count.current++) return;
      const { direction } = (router.history as ShellHistory).lastMove();
      // What stood while this address loaded gives way: a focus the person holds stays theirs.
      // So does one outside the page while the address only fills in what it left out. The page
      // itself has it only when what had it is gone, or after a press on nothing.
      const held = document.activeElement;
      if (
        held &&
        held !== document.body &&
        held !== main.current &&
        (again ||
          (direction === "same" &&
            !main.current?.contains(held) &&
            filledIn(before, address)))
      )
        return say(title);
      if (direction !== "back") main.current?.scrollTo({ top: 0 });
      const last = pressed.on(router.state.location.publicHref);
      const back =
        direction === "back" && last && root.current
          ? findPressed(root.current, last)
          : undefined;
      // A heading that takes the focus is read. Elsewhere the name has to be said.
      (back ?? heading)?.focus({ preventScroll: true });
      if (back || !heading) say(title);
      awaited.current?.();
      if (direction === "back" && last && !back && root.current)
        awaited.current = whenDrawn(root.current, last);
    },
  }));
  return kept;
}

/** Whether an address is the one before with nothing but parameters added to it. */
function filledIn(before: string | undefined, after: string) {
  if (before === undefined) return false;
  const from = new URL(before, location.origin);
  const to = new URL(after, location.origin);
  return (
    from.pathname === to.pathname &&
    [...from.searchParams].every(([name, value]) =>
      to.searchParams.getAll(name).includes(value),
    )
  );
}

/** Gives the focus to what was pressed once a page that was still loading has drawn it, unless
 * the person has gone on by then. Answers how to stop waiting. */
function whenDrawn(root: Element, last: Pressed) {
  const from = document.activeElement;
  const drawn = new MutationObserver(() => {
    const now = document.activeElement;
    const back = findPressed(root, last);
    if (now !== from && now !== document.body) drawn.disconnect();
    else if (back) {
      drawn.disconnect();
      back.focus({ preventScroll: true });
    }
  });
  drawn.observe(root, { childList: true, subtree: true });
  return () => drawn.disconnect();
}

/** What was pressed last on each page, so that Back finds it again. Kept with the router: a
 * page may bring a frame of its own, and the one that goes away takes its state with it. */
const presses = new WeakMap<object, Map<string, Pressed>>();
function usePressed() {
  const router = useRouter();
  const kept = presses.get(router) ?? new Map<string, Pressed>();
  presses.set(router, kept);
  return {
    keep(page: string, pressed: Pressed) {
      kept.delete(page);
      kept.set(page, pressed);
      const [oldest] = kept.keys();
      if (kept.size > 50 && oldest !== undefined) kept.delete(oldest);
    },
    on: (page: string) => kept.get(page),
  };
}

/** Whole pages that say themselves that there is no signal. */
let lost = 0;
const told = new Set<() => void>();
const heard = (tell: () => void) => {
  told.add(tell);
  return () => told.delete(tell);
};
export function useSaysNoSignal(says: boolean) {
  useLayoutEffect(() => {
    if (!says) return;
    const count = (by: number) => {
      lost += by;
      for (const tell of told) tell();
    };
    count(1);
    return () => count(-1);
  }, [says]);
}

/** The strip stays until it has said that the signal is back. Under a page that says "No signal"
 * itself it stands only for changes that wait. */
export function useStrip(on: boolean, waiting: number) {
  const [shown, setShown] = useState(!on);
  const said = useSyncExternalStore(
    heard,
    () => lost > 0,
    () => false,
  );
  const twice = said && !waiting;
  if (!on && !shown) setShown(true);
  if (on && shown && twice) setShown(false);
  return {
    shown: shown && !twice,
    left: useCallback(() => setShown(false), []),
  };
}

/** On a phone the header and the strip are one: `--head` grows by it. */
export function useStripRoom(
  root: RefObject<HTMLElement | null>,
  shown: boolean,
) {
  useLayoutEffect(() => {
    const shell = root.current;
    const strip = shown && shell?.querySelector<HTMLElement>(".shell-signal");
    if (!shell || !strip) return;
    const observer = new ResizeObserver(() =>
      shell.style.setProperty("--strip", `${strip.offsetHeight}px`),
    );
    shell.style.setProperty("--strip", `${strip.offsetHeight}px`);
    observer.observe(strip);
    return () => {
      observer.disconnect();
      shell.style.removeProperty("--strip");
    };
  }, [root, shown]);
}

export const useMedia = (query: string) =>
  useSyncExternalStore(
    useCallback(
      (turned) => {
        const list = matchMedia(query);
        list.addEventListener("change", turned);
        return () => list.removeEventListener("change", turned);
      },
      [query],
    ),
    () => matchMedia(query).matches,
    // Drawn without a window, it is the narrow form.
    () => false,
  );
