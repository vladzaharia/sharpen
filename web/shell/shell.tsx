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
} from "react";
import { Button, type CrestTeam, move, useMotion } from "../../packages/ui/src";
import { volumeOf } from "../../packages/ui/src/motion";
import { paintProps } from "../../packages/ui/src/paint";
import { media } from "../../packages/ui/src/tokens";
import { APP_NAMES, type AppId } from "../../src/core/app-names";
import type { Entry } from "../../src/shell/directory";
import type { Job } from "../../src/shell/jobs";
import type { Level } from "../../src/shell/level";
import {
  address,
  barPlace,
  type Bar as Places,
  placeOf,
} from "../../src/shell/places";
import { BAR_TRAINING } from "../apps/device/privacy";
import { PageBacks, usePageBacks } from "./back";
import { Bar } from "./bar";
import { Everything, placeAt, useEverything } from "./everything";
import { FrameContext, PaneContext } from "./frame";
import {
  Header,
  type Opener,
  type Tool,
  type Viewer,
  type Where,
} from "./header";
import type { ShellHistory } from "./history";
import { leavePage } from "./layers";
import { useRemembered } from "./memory";
import { SAVE_ANSWERED } from "./save-bar";
import { SignTeams } from "./sign";
import { type Signal, SignalStrip } from "./signal";
import { type Field, type Stage, StageContext, tally } from "./stage";
import { useArrivals, useMedia, useStrip, useStripRoom } from "./standing";
import { nameTab } from "./tab";
import { UpdateBy } from "./update-by";

export type ShellProps = {
  app: AppId;
  /** Undefined until the team is loaded. */
  level: Level | undefined;
  entries: Entry[];
  /** What only a search finds. */
  answers?: Entry[];
  /** The search is open or typed in: what only it answers with may be read. */
  onSeek?: () => void;
  /** The entry that is marked, where the address alone does not tell; null marks none. */
  marked?: string | null;
  bar: Places;
  /** What waits in Next, on every page. */
  jobs?: Job[];
  viewer: Viewer;
  where?: Where;
  /** The logos that a `crest:` sign may name. */
  teams: ReadonlyMap<string, CrestTeam>;
  /** Missing in an app that nobody leaves. */
  switcher?: Opener;
  notices?: Opener & { count: number; "data-tour"?: string };
  account: Opener;
  tools?: Tool[];
  signal: Signal;
  children: ReactNode;
};

const plain = (event: MouseEvent) =>
  !(
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
const NOBODY: Job[] = [];
const NO_ANSWERS: Entry[] = [];

/** What every page of an app stands in: header, places, the page, and beside it what it touches.
 * It is one tree at every width, so a turned tablet keeps the page as it is. */
export function Shell({
  app,
  level,
  entries,
  answers = NO_ANSWERS,
  onSeek,
  marked,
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
  const followed = useLocation({
    select: (location) => location.state.followed,
  });
  const { open, show, close } = useEverything();
  const { volume, still } = useMotion();
  const calm = volume === "calm";
  const side = useMedia(media.side);
  const three = useMedia(media.three);

  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const [views, setViews] = useState<HTMLElement | null>(null);
  const [quiet, setQuiet] = useState<HTMLElement | null>(null);
  const [top, setTop] = useState<Field | null>(null);
  const [lit, setLit] = useState<Field | null>(null);
  const [said, setSaid] = useState("");

  const here = useMemo(
    () =>
      marked === undefined
        ? placeOf(pathname, entries, search)
        : entries.find((entry) => entry.id === marked),
    [marked, pathname, entries, search],
  );
  // A host serves one of its places at `/`, which is then that place's own page.
  const page =
    pathname === "/" && here ? address(here.to) : address(pathname, search);
  const at = barPlace(page, undefined, bar, here);
  const shows = (to: string) => page === address(to);
  const isFront =
    (at === "next" && shows(bar.next)) ||
    (at === "main" && !!bar.main && shows(bar.main.to)) ||
    (at === "training" && !!bar.training && shows(bar.training.to));

  const [seen, setSeen] = useRemembered("next.seen", NOBODY);
  // A page that cannot tell what waits shows what was last told, the same on every page.
  const [told, setTold] = useRemembered<number | null>("next.left", null);
  const count = useMemo(
    () =>
      jobs
        ? tally(seen, jobs, Date.now())
        : { seen, left: told ?? 0, done: seen.length - (told ?? 0) },
    [seen, jobs, told],
  );
  useLayoutEffect(() => {
    const ids = (list: Job[]) => list.map(({ id }) => id).join();
    if (ids(count.seen) !== ids(seen)) setSeen(count.seen);
    if (jobs && count.left !== told) setTold(count.left);
  }, [count, seen, setSeen, jobs, told, setTold]);

  // The next first picture names the training place as this one does.
  useLayoutEffect(() => {
    if (!level || (app !== "player" && app !== "gameday")) return;
    const kept = level === "plus" ? "plus" : "training";
    document.documentElement.dataset.training = kept;
    try {
      localStorage.setItem(BAR_TRAINING, kept);
    } catch {
      // Without storage the place waits until the page knows.
    }
  }, [app, level]);

  useKeys(!side);
  useScenesReady();
  const strip = useStrip(signal.on, signal.waiting);
  useStripRoom(root, strip.shown && !side);
  const wing = useWing(aside, three);
  const scrolled = useScrolled(main, three);
  const under = useFieldUnder(main, three && !!top);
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

  // A place of the bar has a way back only for somebody a link in another page brought there.
  const own = usePageBacks();
  const noBack = open || (isFront && !followed && !own.step);
  const arrivals = useArrivals(root, main, () => setSaid(""), setSaid);
  const name = useCallback(
    (title: string) => {
      nameTab(`${title} · ${APP_NAMES[app]}`);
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
      arrivals.arrive(title, heading);
    },
  }));

  const frame = useMemo(
    () => ({
      app,
      level,
      volume,
      entries,
      answers,
      onSeek,
      bar,
      here,
      pane: three ? aside : null,
      views: three ? views : null,
      quiet,
      openEverything: show,
    }),
    [
      app,
      level,
      volume,
      entries,
      answers,
      onSeek,
      bar,
      here,
      three,
      aside,
      views,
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

  // What lies under the header's right end, when that is not the field as it stands.
  const headView =
    open && side
      ? calm
        ? "ground"
        : "search"
      : !three || calm
        ? undefined
        : wing === "none"
          ? scrolled
            ? under
              ? "field"
              : "corner"
            : undefined
          : (picture ?? "ground");
  return (
    <FrameContext value={frame}>
      <PaneContext value={frame}>
        <StageContext value={stage}>
          <SignTeams value={teams}>
            <div
              ref={root}
              className="shell-shell"
              data-app={app}
              data-wing={three ? wing : undefined}
              data-strip={(strip.shown && !side) || undefined}
              onClickCapture={(event) => {
                arrivals.press(event.target);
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
                  noBack
                    ? undefined
                    : (own.step?.press ??
                      (() => {
                        if (!leavePage())
                          void router.navigate(placeAt(router, bar.next));
                      }))
                }
                backDisabled={own.step?.disabled}
                own={!!own.step && !own.step.listed}
                home={bar.next}
                hrefOf={hrefOf}
                onGo={go}
                calm={calm}
                aside={side}
                view={headView}
              />
              {!side && stripAt("head")}
              <div
                className="shell-shell__places"
                data-night={side ? "" : undefined}
                onClickCapture={(event) => {
                  const link =
                    event.target instanceof Element &&
                    event.target.closest('a[aria-current="page"]');
                  if (link && plain(event)) toTop();
                }}
              >
                <Everything
                  waiting={count.left}
                  head={side && stripAt("side")}
                />
              </div>
              <div ref={setViews} className="shell-shell__views" inert={open} />
              <main
                ref={main}
                className="shell-shell__main"
                data-scrolled={scrolled || undefined}
                // Under the colored field the sign's own slab hides what scrolls there.
                data-under={headView === "field" || undefined}
                // The page scrolls by itself from 1100 px, and the arrow keys have to reach it.
                tabIndex={three ? 0 : -1}
                data-scroll-restoration-id="main"
                inert={open}
                // What a page shows beside itself is part of it: its presses come through here too.
                onClickCapture={(event) => {
                  if (
                    plain(event) &&
                    event.target instanceof Element &&
                    event.target.closest("a[href]")
                  )
                    (router.history as ShellHistory).follow();
                }}
              >
                <PageBacks.Provider value={own.register}>
                  {children}
                </PageBacks.Provider>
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
              <UpdateBy />
              <p role="status" className="sr-only">
                {said}
              </p>
            </div>
          </SignTeams>
        </StageContext>
      </PaneContext>
    </FrameContext>
  );
}

const FIELDS =
  "textarea, select, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=reset], [type=file], [type=color])";

const SCENES = "/scenes.css";

/** The look of an error page, read while nothing else happens: a page that is refused later
 * is not blank until its styles are here, and they are here without a signal too. */
function useScenesReady() {
  useEffect(() => {
    let here = true;
    const inPage = () =>
      document.querySelector(`link[rel="stylesheet"][href="${SCENES}"]`);
    // Fetched first, so that one that fails is never put in. A plain element, which React takes
    // over as it does a server's: its own early read turns a page left meanwhile into an error.
    const read = () => {
      if (inPage()) return;
      void fetch(SCENES).then(
        ({ ok }) => {
          if (!ok || !here || inPage()) return;
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = SCENES;
          link.dataset.precedence = "default";
          link.onerror = () => link.remove();
          document.head.appendChild(link);
        },
        () => {},
      );
    };
    let drop: () => void;
    if ("requestIdleCallback" in window) {
      const asked = requestIdleCallback(read, { timeout: 5000 });
      drop = () => cancelIdleCallback(asked);
    } else {
      const asked = setTimeout(read, 1000);
      drop = () => clearTimeout(asked);
    }
    addEventListener("online", read);
    return () => {
      here = false;
      drop();
      removeEventListener("online", read);
    };
  }, []);
}

/** The frames standing, which share the page's class. */
let frames = 0;

/** `data-keys` while a field has the focus on a phone: the bar makes way for the keys, and
 * `--screen` stays the height without them, so no poster shrinks. */
function useKeys(phone: boolean) {
  useLayoutEffect(() => {
    const { documentElement: page } = document;
    // Going from one app to another, the next frame is up before the last one leaves.
    frames += 1;
    page.classList.add("shell-shell__page");
    return () => {
      frames -= 1;
      if (!frames) page.classList.remove("shell-shell__page");
    };
  }, []);
  useEffect(() => {
    if (!phone || !matchMedia("(pointer: coarse)").matches) return;
    const { documentElement: page } = document;
    const typing = () => !!document.activeElement?.matches(FIELDS);
    // A press that takes the focus off a field ends first, or the bar comes back
    // under it and takes the click. A finger's focus moves after `pointerup`, so the
    // press ends with its click.
    let pressed = false;
    // A pressed Save keeps the bar away until its answer, so that it stands where it was pressed.
    let saving = false;
    const follow = () => {
      if (typing() === page.hasAttribute("data-keys")) return;
      if ((pressed || saving) && !typing()) return;
      page.toggleAttribute("data-keys");
      if (typing()) page.style.setProperty("--screen", `${innerHeight}px`);
      else page.style.removeProperty("--screen");
    };
    // From one field to the next nothing changes.
    const left = () => requestAnimationFrame(follow);
    const press = () => {
      pressed = true;
      saving = false;
    };
    const release = (event: Event) => {
      pressed = false;
      saving = !!(event.target as Element).closest?.(
        '.shell-save-bar__do [type="submit"]',
      );
      requestAnimationFrame(follow);
    };
    const answered = () => {
      saving = false;
      follow();
    };
    const turned = () => {
      page.removeAttribute("data-keys");
      follow();
    };
    follow();
    document.addEventListener("focusin", follow);
    document.addEventListener("focusout", left);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("click", release, true);
    document.addEventListener("contextmenu", release, true);
    document.addEventListener("pointercancel", release, true);
    screen.orientation?.addEventListener("change", turned);
    document.addEventListener(SAVE_ANSWERED, answered);
    return () => {
      document.removeEventListener(SAVE_ANSWERED, answered);
      document.removeEventListener("focusin", follow);
      document.removeEventListener("focusout", left);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("click", release, true);
      document.removeEventListener("contextmenu", release, true);
      document.removeEventListener("pointercancel", release, true);
      screen.orientation?.removeEventListener("change", turned);
      page.removeAttribute("data-keys");
      page.style.removeProperty("--screen");
    };
  }, [phone]);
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
  // It comes in from its own edge. A page that opens with it has it from the start.
  const before = useRef<Wing | null>(null);
  useLayoutEffect(() => {
    const came = before.current === "none" && wing !== "none";
    const settling = wing === "none" && !!aside?.childElementCount;
    before.current = aside && three && !settling ? wing : null;
    // Front Office's comes in by its style alone: two entrances at once leave it unseen.
    if (!came || !aside || volumeOf(aside) === "calm") return;
    const run = move(
      aside,
      { translate: "0 0", opacity: 1 },
      { from: { translate: "56px 0", opacity: 0 }, ms: 220 },
    );
    void run.finished.then(() => {
      aside.style.translate = "";
      aside.style.opacity = "";
    });
  }, [aside, three, wing]);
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

/** Whether the page's colored field still lies under the header's right end. The
 * observer looks at a strip at the top of the page, so nothing runs on each scroll. */
function useFieldUnder(main: RefObject<HTMLElement | null>, on: boolean) {
  const [under, setUnder] = useState(false);
  useLayoutEffect(() => {
    const page = main.current;
    if (!page || !on) return setUnder(false);
    let field: Element | null = null;
    let seen: IntersectionObserver | undefined;
    const watch = (again?: boolean) => {
      const next = page.querySelector("[data-paint]:not(button, a)");
      if (next === field && !again) return;
      field = next;
      seen?.disconnect();
      if (!field) return setUnder(false);
      seen = new IntersectionObserver(
        ([entry]) => setUnder(!!entry?.isIntersecting),
        {
          root: page,
          // Down to the middle of the slab behind the account sign.
          rootMargin: `0px 0px -${Math.max(0, page.clientHeight - 30)}px`,
        },
      );
      seen.observe(field);
    };
    watch();
    const changed = new MutationObserver(() => watch());
    changed.observe(page, { childList: true, subtree: true });
    const resized = new ResizeObserver(() => watch(true));
    resized.observe(page);
    return () => {
      seen?.disconnect();
      changed.disconnect();
      resized.disconnect();
    };
  }, [main, on]);
  return under;
}

/** What lies under the header's right end in the third pane: the ice of a line or a
 * pale picture, on which the bell turns dark, or a picture, which gives it a black corner. */
function usePicture(aside: HTMLElement | null, beside: boolean) {
  const [picture, setPicture] = useState<"ice" | "corner">();
  useLayoutEffect(() => {
    if (!aside || !beside) return setPicture(undefined);
    const look = () => {
      const first = aside.querySelector(".ui-iced, [data-ice], .layer-fill");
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
          : first?.matches(".ui-iced, [data-ice], :has(> .ui-iced)")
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
