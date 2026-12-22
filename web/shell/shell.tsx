import { useLocation, useRouter } from "@tanstack/react-router";
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, type CrestTeam, useMotion } from "../../packages/ui/src";
import { paintProps } from "../../packages/ui/src/paint";
import { media } from "../../packages/ui/src/tokens";
import { APP_NAMES, type AppId } from "../../src/core/app-names";
import type { Entry } from "../../src/shell/directory";
import type { Job } from "../../src/shell/jobs";
import type { Level } from "../../src/shell/level";
import { type Bar as Places, placeOf } from "../../src/shell/places";
import { Bar, type BarPlace, Slats } from "./bar";
import { Everything, placeAt, useEverything } from "./everything";
import { FrameContext } from "./frame";
import {
  Header,
  type Opener,
  type Tool,
  type Viewer,
  type Where,
} from "./header";
import type { ShellHistory } from "./history";
import { useRemembered } from "./memory";
import { SignTeams } from "./sign";
import { type Signal, SignalStrip } from "./signal";
import {
  type Field,
  findPressed,
  type Pressed,
  pressedOn,
  type Stage,
  StageContext,
  tally,
} from "./stage";

export type ShellProps = {
  app: AppId;
  /** Undefined until the team is loaded. */
  level: Level | undefined;
  entries: Entry[];
  /** What only a search finds. */
  answers?: Entry[];
  bar: Places;
  /** What waits in Next, on every page. */
  jobs: Job[];
  viewer: Viewer;
  where?: Where;
  /** The logos that a `crest:` sign may name. */
  teams: ReadonlyMap<string, CrestTeam>;
  /** Missing in an app that nobody leaves. */
  switcher?: Opener;
  notices?: Opener & { count: number };
  account: Opener;
  tools?: Tool[];
  signal: Signal;
  children: ReactNode;
};

const useMedia = (query: string) =>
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
  );

const plain = (event: MouseEvent) =>
  !(
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
const front = (path: string) =>
  path.replace(/[?#].*$/, "").replace(/\/+$/, "") || "/";
const NOBODY: Job[] = [];
const NO_ANSWERS: Entry[] = [];

/** What every page of an app stands in: header, places, the page, and beside it what it touches.
 * It is one tree at every width, so a turned tablet keeps the page as it is. */
export function Shell({
  app,
  level,
  entries,
  answers = NO_ANSWERS,
  bar,
  jobs,
  viewer,
  where,
  teams,
  switcher,
  notices,
  account,
  tools,
  signal,
  children,
}: ShellProps) {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const search = useLocation({ select: (location) => location.searchStr });
  const { open, show, close } = useEverything();
  const { volume, still } = useMotion();
  const calm = volume === "calm";
  const side = useMedia(media.side);
  const three = useMedia(media.three);

  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const [quiet, setQuiet] = useState<HTMLElement | null>(null);
  const [top, setTop] = useState<Field | null>(null);
  const [lit, setLit] = useState<Field | null>(null);
  const [said, setSaid] = useState("");

  const here = useMemo(
    () => placeOf(pathname, entries, search),
    [pathname, entries, search],
  );
  const at = placeInBar(pathname, bar, here);
  const isFront =
    (at === "next" && front(pathname) === front(bar.next)) ||
    (at === "main" && front(pathname) === front(bar.main.to)) ||
    (at === "training" &&
      !!bar.training &&
      front(pathname) === front(bar.training.to));

  const [seen, setSeen] = useRemembered("next.seen", NOBODY);
  const count = useMemo(() => tally(seen, jobs, Date.now()), [seen, jobs]);
  useLayoutEffect(() => {
    const ids = (list: Job[]) => list.map(({ id }) => id).join();
    if (ids(count.seen) !== ids(seen)) setSeen(count.seen);
  }, [count, seen, setSeen]);

  useKeys(!side);
  const strip = useStrip(signal.on);
  useStripRoom(root, strip.shown && !side);
  const wing = useWing(aside, three);
  const scrolled = useScrolled(main, three);
  const picture = usePicture(aside, wing === "beside");
  useTurn(main, three);

  const toTop = useCallback(() => {
    // One of the two scrolls, and a second smooth scroll would call off the first.
    (three ? main.current : window)?.scrollTo({
      top: 0,
      behavior: still ? "instant" : "smooth",
    });
  }, [still, three]);
  const hrefOf = useCallback(
    (to: string) => router.buildLocation(placeAt(router, to)).publicHref,
    [router],
  );
  const go = (event: MouseEvent<HTMLAnchorElement>, to: string) => {
    if (!plain(event)) return;
    event.preventDefault();
    const stays = hrefOf(to) === router.state.location.publicHref;
    if (open && stays) close();
    if (stays) toTop();
    else void router.navigate(placeAt(router, to));
  };

  const pressed = usePressed();
  const awaited = useRef<() => void>(undefined);
  useEffect(() => () => awaited.current?.(), []);
  const arrivals = useRef(0);
  const name = useCallback(
    (title: string) => {
      document.title = `${title} · ${APP_NAMES[app]}`;
    },
    [app],
  );
  const [stage] = useState<Stage>(() => ({
    name,
    setTop,
    setLit,
    setQuiet,
    arrive(title, heading) {
      name(title);
      setSaid("");
      // The first page of all takes nothing: the browser reads it from its start.
      if (!arrivals.current++) return;
      const { direction } = (router.history as ShellHistory).lastMove();
      if (direction !== "back") main.current?.scrollTo({ top: 0 });
      const last = pressed.on(router.state.location.publicHref);
      const back =
        direction === "back" && last && root.current
          ? findPressed(root.current, last)
          : undefined;
      // A heading that takes the focus is read. Elsewhere the name has to be said.
      (back ?? heading)?.focus({ preventScroll: true });
      if (back || !heading) setSaid(title);
      awaited.current?.();
      if (direction === "back" && last && !back && root.current)
        awaited.current = whenDrawn(root.current, last);
    },
  }));

  const frame = useMemo(
    () => ({
      app,
      level,
      volume,
      entries,
      answers,
      bar,
      here,
      pane: three ? aside : null,
      quiet,
      openEverything: show,
    }),
    [
      app,
      level,
      volume,
      entries,
      answers,
      bar,
      here,
      three,
      aside,
      quiet,
      show,
    ],
  );
  const stripAt = (where: "head" | "side") => (
    <SignalStrip
      signal={signal}
      shown={strip.shown}
      where={where}
      onLeft={strip.left}
      raised={
        open ||
        calm ||
        !top ||
        !!top.quiet ||
        top.paint === "black" ||
        top.paint === "steel" ||
        top.paint === "trouble"
      }
    />
  );

  return (
    <FrameContext value={frame}>
      <StageContext value={stage}>
        <SignTeams value={teams}>
          <div
            ref={root}
            className="shell-shell"
            data-app={app}
            data-wing={three ? wing : undefined}
            data-strip={(strip.shown && !side) || undefined}
            onClickCapture={(event) => {
              const last = pressedOn(event.target);
              if (last) pressed.keep(router.state.location.publicHref, last);
            }}
          >
            <Button
              variant="primary"
              className="shell-shell__skip"
              onClick={() =>
                main.current
                  ?.querySelector<HTMLElement>("h1")
                  ?.focus({ preventScroll: true })
              }
            >
              Skip to {at === "next" ? "next" : "page"}
            </Button>
            <Header
              app={app}
              where={where}
              viewer={viewer}
              tools={tools}
              switcher={switcher}
              notices={notices}
              account={account}
              top={calm || (open && !side) ? null : top}
              back={
                isFront || open
                  ? undefined
                  : () =>
                      router.history.canGoBack()
                        ? router.history.back()
                        : void router.navigate(placeAt(router, bar.next))
              }
              home={bar.next}
              hrefOf={hrefOf}
              onGo={go}
              calm={calm}
              view={
                open && side
                  ? calm
                    ? "ground"
                    : "search"
                  : !three || calm
                    ? undefined
                    : wing === "none"
                      ? scrolled
                        ? "corner"
                        : undefined
                      : (picture ?? "ground")
              }
            />
            {!side && stripAt("head")}
            <div
              className="shell-shell__places"
              onClickCapture={(event) => {
                const link =
                  event.target instanceof Element &&
                  event.target.closest('a[aria-current="page"]');
                if (link && plain(event)) toTop();
              }}
            >
              <Everything
                count={<Slats {...count} />}
                head={side && stripAt("side")}
              />
            </div>
            <main
              ref={main}
              className="shell-shell__main"
              // The page scrolls by itself from 1100 px, and the arrow keys have to reach it.
              tabIndex={three ? 0 : -1}
              data-scroll-restoration-id="main"
              inert={open}
            >
              {children}
            </main>
            {lit && three && wing === "beside" && !calm && (
              <span
                {...paintProps(lit.paint, lit.quiet)}
                className="shell-shell__lit"
                aria-hidden="true"
              />
            )}
            <aside
              ref={setAside}
              className="shell-shell__side"
              aria-label="Details"
              inert={open}
            />
            <Bar
              places={bar}
              level={level}
              at={open ? "everything" : at}
              count={count}
              hrefOf={hrefOf}
              onGo={go}
              onEverything={open ? close : show}
            />
            <p role="status" className="sr-only">
              {said}
            </p>
          </div>
        </SignTeams>
      </StageContext>
    </FrameContext>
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

/** Which of the four holds this page. */
function placeInBar(
  pathname: string,
  { next, main, training }: Places,
  here: Entry | undefined,
): BarPlace | undefined {
  if (front(pathname) === front(next)) return "next";
  if (here?.id === main.id) return "main";
  if (training && here?.group === "training") return "training";
}

/** What was pressed last on each page, so that Back finds it again. */
function usePressed() {
  const [kept] = useState(() => new Map<string, Pressed>());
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

const FIELDS =
  "textarea, select, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=reset], [type=file], [type=color])";

/** `data-keys` while a field has the focus on a phone: the bar makes way for the keys, and
 * `--screen` stays the height without them, so no poster shrinks. */
function useKeys(phone: boolean) {
  useLayoutEffect(() => {
    const { documentElement: page } = document;
    page.classList.add("shell-shell__page");
    return () => page.classList.remove("shell-shell__page");
  }, []);
  useEffect(() => {
    if (!phone || !matchMedia("(pointer: coarse)").matches) return;
    const { documentElement: page } = document;
    const typing = () => !!document.activeElement?.matches(FIELDS);
    const follow = () => {
      if (typing() === page.hasAttribute("data-keys")) return;
      page.toggleAttribute("data-keys");
      if (typing()) page.style.setProperty("--screen", `${innerHeight}px`);
      else page.style.removeProperty("--screen");
    };
    // From one field to the next nothing changes.
    const left = () => requestAnimationFrame(follow);
    const turned = () => {
      page.removeAttribute("data-keys");
      follow();
    };
    follow();
    document.addEventListener("focusin", follow);
    document.addEventListener("focusout", left);
    screen.orientation?.addEventListener("change", turned);
    return () => {
      document.removeEventListener("focusin", follow);
      document.removeEventListener("focusout", left);
      screen.orientation?.removeEventListener("change", turned);
      page.removeAttribute("data-keys");
      page.style.removeProperty("--screen");
    };
  }, [phone]);
}

/** The strip stays until it has said that the signal is back. */
function useStrip(on: boolean) {
  const [shown, setShown] = useState(!on);
  if (!on && !shown) setShown(true);
  return { shown, left: useCallback(() => setShown(false), []) };
}

/** On a phone the header and the strip are one: `--head` grows by it. */
function useStripRoom(root: RefObject<HTMLElement | null>, shown: boolean) {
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

/** Beside the page stands what it touches, over it a task, or nothing: then the page has all the room. */
type Wing = "beside" | "over" | "none";
function useWing(aside: HTMLElement | null, three: boolean): Wing {
  const [wing, setWing] = useState<Wing>("none");
  useLayoutEffect(() => {
    if (!aside || !three) return setWing("none");
    const look = () =>
      setWing(
        aside.querySelector(":scope > .shell-side--touches")
          ? "beside"
          : aside.childElementCount
            ? "over"
            : "none",
      );
    look();
    const observer = new MutationObserver(look);
    observer.observe(aside, { childList: true });
    return () => observer.disconnect();
  }, [aside, three]);
  return wing;
}

/** Whether the page runs under the header's right end. */
function useScrolled(main: RefObject<HTMLElement | null>, three: boolean) {
  const [scrolled, setScrolled] = useState(false);
  useLayoutEffect(() => {
    const page = main.current;
    if (!page || !three) return setScrolled(false);
    const look = () => setScrolled(page.scrollTop > 6);
    look();
    page.addEventListener("scroll", look, { passive: true });
    return () => page.removeEventListener("scroll", look);
  }, [main, three]);
  return scrolled;
}

/** What lies under the header's right end in the third pane: the ice of a line, on which the bell
 * turns dark, or a picture, which gives it a black corner. */
function usePicture(aside: HTMLElement | null, beside: boolean) {
  const [picture, setPicture] = useState<"ice" | "corner">();
  useLayoutEffect(() => {
    if (!aside || !beside) return setPicture(undefined);
    const look = () => {
      const first = aside.querySelector(".ui-iced, .layer-fill");
      const box = first?.getBoundingClientRect();
      const { top } = aside.getBoundingClientRect();
      const under =
        box &&
        !aside.querySelector(":scope > .shell-side--task") &&
        box.top <= top + 6 &&
        box.bottom > top + 64;
      setPicture(
        !under
          ? undefined
          : first?.matches(".ui-iced, :has(> .ui-iced)")
            ? "ice"
            : "corner",
      );
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(aside, { childList: true, subtree: true });
    aside.addEventListener("scroll", look, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      aside.removeEventListener("scroll", look, true);
    };
  }, [aside, beside]);
  return picture;
}

/** At 1100 px the page takes over the scrolling from the window. It stays where it was read. */
function useTurn(main: RefObject<HTMLElement | null>, three: boolean) {
  const share = useRef(0);
  useLayoutEffect(() => {
    const scroller = three ? main.current : document.documentElement;
    if (!scroller) return;
    const room = () => scroller.scrollHeight - scroller.clientHeight;
    if (share.current && !scroller.scrollTop)
      scroller.scrollTop = share.current * room();
    const follow = () => {
      share.current = room() > 0 ? scroller.scrollTop / room() : 0;
    };
    const from = three ? scroller : window;
    from.addEventListener("scroll", follow, { passive: true });
    return () => from.removeEventListener("scroll", follow);
  }, [main, three]);
}
