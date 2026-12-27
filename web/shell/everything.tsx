import { useLocation, useRouter, useRouterState } from "@tanstack/react-router";
import { ListTodo } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { drag, Empty, flip, move } from "../../packages/ui/src";
import { durations, media } from "../../packages/ui/src/tokens";
import { wearOf } from "../../packages/ui/src/wear";
import { ownerOf } from "../../src/hosts";
import type { GroupId } from "../../src/shell/app";
import type { Entry } from "../../src/shell/directory";
import { HoneMark } from "../apps/hone/mark";
import { appHref } from "../client";
import { SIDE, sideAt } from "./area";
import { Find } from "./find";
import { useFrame } from "./frame";
import {
  allGroups,
  besideIn,
  type Folds,
  foundGroups,
  type Group,
  openGroups,
  pressGroup,
} from "./groups";
import { useBackCloses, useLayer } from "./layers";
import { useRemembered } from "./memory";
import { PlaceSign } from "./sign";

/** Everything as a layer: the page on a phone, the search across the whole screen wider. While it
 * is open, what stands beside it is out of reach. */
export const useEverything = () => useLayer("everything");

const beside = () => matchMedia(media.side);
const onTurn = (turned: () => void) => {
  const list = beside();
  list.addEventListener("change", turned);
  return () => list.removeEventListener("change", turned);
};

/** Pixels a finger pulls at least, and pixels per millisecond that count as a flick. */
const PULL = { least: 40, flick: 0.5 };
/** Milliseconds the search takes across a wide screen, and back. */
const ACROSS = { out: 380, back: 200 };
/** Results below this number are shown large on a wide screen. */
const FEW = 8;

const at = (x: string | number, y: string | number) =>
  `${typeof x === "number" ? `${x}px` : x} ${typeof y === "number" ? `${y}px` : y}`;
const cut = (...corners: [string | number, string | number][]) =>
  `polygon(${corners.map(([x, y]) => at(x, y)).join(", ")})`;
const tan = (element: Element) =>
  Number.parseFloat(getComputedStyle(element).getPropertyValue("--tan")) || 0;
/** Everything as wide as the pane, and pushed down below the screen, with the cut as its edge. */
const asPane = (width: number) =>
  cut([0, 0], [width, 0], [width, "100%"], [0, "100%"]);
const below = (element: HTMLElement) =>
  cut(
    [0, `calc(100% + ${element.offsetWidth * tan(element)}px)`],
    ["100%", "100%"],
    ["100%", "100%"],
    [0, "100%"],
  );

const typing = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest(
    "input, textarea, select, [contenteditable]:not([contenteditable=false])",
  );

/** What the arrows walk through without a search: open rows and the names of groups. */
const stopsIn = (element: HTMLElement | null) =>
  [...(element?.querySelectorAll<HTMLElement>("a, button") ?? [])].filter(
    (stop) => stop.getClientRects().length,
  );

type Pick = (
  entry: { to: Entry["to"]; sheet?: Entry["sheet"] },
  event: MouseEvent,
) => void;

const Row = memo(function Row({
  entry,
  id,
  within,
  here,
  open,
  top,
  onPick,
}: {
  entry: Entry;
  /** Set while it is an answer of the search. */
  id?: string;
  /** The name of its group, for an answer that stands without a heading. */
  within?: string;
  here: boolean;
  /** It is open beside the page. */
  open: boolean;
  top: boolean;
  onPick: Pick;
}) {
  const router = useRouter();
  const { show } = useLayer(entry.sheet ?? "");
  const { name, fact, sign, sheet } = entry;
  const game = !id && entry.group === "games" && sign.startsWith("crest:");
  const when = game && fact ? WHEN.exec(fact.text) : null;
  return (
    <li
      role={id && "presentation"}
      data-wear={wearOf(name)}
      data-game={game || undefined}
    >
      <a
        {...(id && { id, role: "option", tabIndex: -1, "aria-selected": top })}
        className="shell-everything__row"
        href={
          guide(entry.to)
            ? appHref(entry.to)
            : router.buildLocation(placeAt(router, entry.to)).publicHref
        }
        aria-current={here ? "page" : open ? "true" : undefined}
        aria-haspopup={sheet && !id ? "dialog" : undefined}
        onClick={(event) => {
          onPick(entry, event);
          if (sheet && event.defaultPrevented) show();
        }}
      >
        <span className="shell-everything__sign">
          <PlaceSign sign={sign} name={name} />
        </span>
        <span className="shell-everything__name">{name}</span>
        {within && (
          <span className="shell-everything__within"> in {within}</span>
        )}
        {fact && (
          <span
            className="shell-everything__fact"
            data-tone={fact.tone}
            data-when={when ? "" : undefined}
          >
            {" "}
            {when ? (
              <>
                <span>{when[1]} </span>
                <span>{when[2]}</span>
              </>
            ) : (
              fact.text
            )}
          </span>
        )}
      </a>
    </li>
  );
});

/** A day and a time: on one line with the name, the day goes first. */
const WHEN = /^(.*\S)\s(\d{1,2}:\d\d\s[AP]M)$/;

/** The guides are pages of their own, outside the router: the browser follows them. */
const guide = (path: string) => ownerOf(path.split(/[?#]/)[0] ?? "") === "docs";

/** The parts of a path as the router wants them. */
export function placeAt(router: ReturnType<typeof useRouter>, path: string) {
  // `?side=…` opens beside the page the person is on.
  if (path.startsWith("?"))
    return sideAt(
      new URLSearchParams(path).get(SIDE) ?? "",
    ) as unknown as Parameters<typeof router.buildLocation>[0];
  const { pathname, search, hash } = new URL(path, "https://place.invalid");
  return {
    to: pathname,
    search: router.options.parseSearch?.(search) ?? {},
    hash: hash.slice(1),
  } as Parameters<typeof router.buildLocation>[0];
}

/** Every place there is, and the search over all of them. From 768 px the pane on the left, which
 * the search can spread over the screen; below that a page over the page. */
export function Everything({
  waiting = 0,
  head,
}: {
  /** How many jobs wait on Next. */
  waiting?: number;
  /** What stands above Next from 768 px, such as the lost signal. */
  head?: ReactNode;
}) {
  const { app, level, volume, entries, answers, onSeek, here, bar } =
    useFrame();
  const { open, show, close } = useEverything();
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const side = useSyncExternalStore(onTurn, () => beside().matches);
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [left, setLeft] = useRemembered<Folds | null>("everything", null);
  const own = useId();

  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  /** It was opened from the keyboard, so the field takes the focus on a phone too. */
  const byKey = useRef(false);
  /** It leaves with its page, or under a finger. `from` is where a place was chosen. */
  const leaves = useRef<"page" | "finger" | { from: string } | null>(null);
  const now = useRef({ open, side });

  const view = drawn ? (side ? "wide" : "page") : side ? "pane" : "away";
  const finding = query.trim() !== "";
  const seeking = open || finding;
  useEffect(() => {
    if (seeking) onSeek?.();
  }, [seeking, onSeek]);
  const groups = useMemo(
    () =>
      finding
        ? foundGroups(app, level, entries, answers, query)
        : allGroups(app, level, entries),
    [app, level, entries, answers, query, finding],
  );
  // What is open beside the page is marked as well.
  const marked = useRouterState({
    select: ({ location }) =>
      besideIn(groups, (location.search as { side?: string }).side),
  });
  const total = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const folds = view === "pane" && !finding;
  const opened = openGroups(
    app,
    groups.map(({ id }) => id),
    here?.group,
    left,
  );

  const type = (value: string) => {
    setQuery(value);
    setActive(0);
    list.current?.scrollTo({ top: 0 });
    if (view === "wide") root.current?.scrollTo({ top: 0 });
  };

  useBackCloses(open, close);

  // A turned tablet keeps what was typed: the page becomes the wide search, and the other way round.
  useLayoutEffect(() => {
    if (now.current.side === side) return;
    now.current.side = side;
    if (side && open && !finding) {
      leaves.current = "page";
      close();
    }
  }, [side, open, finding, close]);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || now.current.open === open) return;
    now.current.open = open;
    const left = leaves.current;
    leaves.current = null;
    // A choice that went nowhere, such as "stay" on an unsaved page, is no way out.
    const reason =
      left && typeof left === "object"
        ? left.from === router.state.location.publicHref
          ? null
          : "page"
        : left;
    if (open) {
      opener.current = document.activeElement;
      if (side) spread(element);
      else
        move(
          element,
          { clipPath: getComputedStyle(element).clipPath },
          { from: { clipPath: below(element) }, ms: durations.everythingIn },
        );
      const toField = byKey.current || matchMedia("(pointer: fine)").matches;
      byKey.current = false;
      // On a phone the keys would cover the list before anybody has read it.
      (toField ? field.current : element)?.focus({ preventScroll: true });
      return;
    }
    const gone = () => {
      if (now.current.open) return;
      setDrawn(false);
      setQuery("");
      setActive(0);
    };
    if (reason === "page") {
      gone();
      // Another place under the same name makes no arrival, and the closed list drops the focus.
      // Two frames: a page that moves the focus itself goes first.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const at = document.activeElement;
          if (
            at === document.body ||
            (element.contains(at) && !at?.getClientRects().length)
          )
            document
              .querySelector<HTMLElement>("main h1")
              ?.focus({ preventScroll: true });
        }),
      );
      return;
    }
    const inside = element.contains(document.activeElement);
    if (inside || document.activeElement === document.body) {
      const back = opener.current;
      if (back instanceof HTMLElement && back !== document.body)
        back.focus({ preventScroll: true });
      if (element.contains(document.activeElement))
        (document.activeElement as HTMLElement).blur();
    }
    const away =
      reason === "finger"
        ? move(
            element,
            { translate: `0 ${element.offsetHeight}px` },
            { ms: durations.everythingOut },
          )
        : side
          ? move(
              element,
              { clipPath: asPane(paneWidth(element)) },
              { ms: ACROSS.back },
            )
          : move(
              element,
              { clipPath: below(element) },
              { ms: durations.everythingOut },
            );
    away.finished.then(gone);
  }, [open, side, router]);

  // What has left is let go once it is out of sight.
  useLayoutEffect(() => {
    const element = root.current;
    if (drawn || !element) return;
    element.style.translate = "";
    for (const motion of element.getAnimations()) motion.cancel();
  }, [drawn]);

  useEffect(() => {
    const element = root.current;
    if (view !== "page" || !element) return;
    return drag(element, {
      axis: "y",
      start: ({ pointerType }, delta) =>
        pointerType !== "mouse" &&
        delta > 0 &&
        (list.current?.scrollTop ?? 0) <= 0,
      move(delta) {
        element.style.translate = `0 ${delta < 0 ? delta / 6 : delta}px`;
      },
      end(delta, velocity) {
        if (
          delta > PULL.least &&
          (velocity > PULL.flick || delta > element.offsetHeight / 3)
        ) {
          leaves.current = "finger";
          return close();
        }
        flip([element], () => {
          element.style.translate = "";
        });
      },
    });
  }, [view, close]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const element = root.current;
      // On the window, after the page's own keys: a page with a search of its own takes "/" first.
      // Under a dialog it is as far away as the rest of the page.
      if (
        !element ||
        event.defaultPrevented ||
        event.isComposing ||
        element.closest("[inert], [aria-hidden=true]") ||
        element.parentElement?.closest("[inert], [aria-hidden=true]")
      )
        return;
      const { key, metaKey, ctrlKey, altKey, target } = event;
      if (key === "Escape" && open) {
        event.preventDefault();
        return close();
      }
      const slash = key === "/" && !metaKey && !ctrlKey && !typing(target);
      const letter =
        key.toLowerCase() === "k" && (metaKey || ctrlKey) && !altKey;
      // With one place there is nothing to open or find.
      if ((!slash && !letter) || entries.length < 2) return;
      event.preventDefault();
      if (open) return field.current?.focus();
      byKey.current = true;
      show();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, show, close, entries.length]);

  // Said once the typing rests, so that a reader hears one number and not five.
  const [said, setSaid] = useState("");
  useEffect(() => {
    const words = !finding
      ? ""
      : total
        ? `${total} ${total === 1 ? "result" : "results"}`
        : "Nothing by that name.";
    const waits = setTimeout(() => setSaid(words), words ? 400 : 0);
    return () => clearTimeout(waits);
  }, [finding, total]);

  const answerId = (index: number) => `${own}answer-${index}`;
  const step = (by: number) => {
    const next = (active + by + total) % total;
    setActive(next);
    document.getElementById(answerId(next))?.scrollIntoView({
      block: "nearest",
    });
  };
  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const { key } = event;
    if (key === "Escape" && query && view !== "wide") {
      event.preventDefault();
      type("");
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (finding && total) step(key === "ArrowDown" ? 1 : -1);
      else if (key === "ArrowDown") stopsIn(list.current)[0]?.focus();
    } else if (key === "Enter") {
      event.preventDefault();
      if (finding) document.getElementById(answerId(active))?.click();
    }
  };
  // Without a search the places are links, and the arrows walk from one to the next.
  useEffect(() => {
    const element = list.current;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const all = stopsIn(element);
      const from = all.indexOf(document.activeElement as HTMLElement);
      if (from < 0) return;
      event.preventDefault();
      const to = from + (event.key === "ArrowDown" ? 1 : -1);
      (to < 0 ? field.current : all[to])?.focus();
    };
    element?.addEventListener("keydown", onKey);
    return () => element?.removeEventListener("keydown", onKey);
  }, []);

  const picked = useRef<Pick>(() => {});
  useLayoutEffect(() => {
    picked.current = (entry, event) => {
      if (
        event.defaultPrevented ||
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        guide(entry.to)
      )
        return;
      event.preventDefault();
      const to = placeAt(router, entry.to);
      const stays =
        !!entry.sheet ||
        router.buildLocation(to).publicHref ===
          router.state.location.publicHref;
      if (open) {
        // The list stays until the next page is drawn, and goes with this one.
        if (stays) close();
        else leaves.current = { from: router.state.location.publicHref };
      } else type("");
      if (!stays) router.navigate(to);
    };
  });
  const [pick] = useState<Pick>(
    () => (entry: Parameters<Pick>[0], event: MouseEvent) =>
      picked.current(entry, event),
  );

  const fold = (id: GroupId) => {
    const sections = [
      ...(list.current?.querySelectorAll<HTMLElement>("section") ?? []),
    ];
    const next = pressGroup(app, opened, id);
    flip(
      sections,
      () => flushSync(() => setLeft({ at: here?.group, open: next })),
      { ms: durations.everythingIn, spring: "settle" },
    );
    if (!next.includes(id)) return;
    const rows = document.getElementById(`${own}${id}`)?.children ?? [];
    [...rows].slice(0, 12).forEach((row, index) => {
      move(
        row,
        { opacity: 1, translate: "0 0" },
        {
          from: { opacity: 0, translate: "-14px 0" },
          ms: 220,
          delay: 30 + index * 16,
        },
      );
    });
  };

  let answer = 0;
  return (
    <nav
      ref={root}
      className="shell-everything"
      data-plain=""
      data-view={view}
      data-app={app}
      data-calm={volume === "calm" || undefined}
      data-finding={finding || undefined}
      data-few={(finding && total <= FEW) || undefined}
      aria-label={side ? "Places" : "Everything"}
      tabIndex={-1}
    >
      {view === "pane" && head}
      <Find
        ref={field}
        view={view === "away" ? "page" : view}
        calm={volume === "calm"}
        value={query}
        list={finding && total ? `${own}list` : undefined}
        active={finding && total ? answerId(active) : undefined}
        onChange={(value) => {
          type(value);
          if (!value) field.current?.focus();
        }}
        onKeyDown={onFieldKey}
        onClose={close}
      />
      <div ref={list} className="shell-everything__list">
        {/* In Front Office the front page is one of the entries. */}
        {!finding && app !== "dashboard" && !bar.once && (
          <ul className="shell-everything__first">
            <li>
              <a
                className="shell-everything__row shell-everything__next"
                href={
                  router.buildLocation(placeAt(router, bar.next)).publicHref
                }
                aria-current={
                  !here &&
                  pathname.replace(/\/$/, "") ===
                    bar.next.replace(/[?#].*$/, "").replace(/\/$/, "")
                    ? "page"
                    : undefined
                }
                onClick={(event) => pick({ to: bar.next }, event)}
              >
                <span className="shell-everything__sign">
                  <ListTodo aria-hidden="true" />
                </span>
                <span className="shell-everything__name">Next</span>
                {waiting > 0 && (
                  <span className="shell-everything__fact">
                    {" "}
                    {waiting} to do
                  </span>
                )}
              </a>
            </li>
          </ul>
        )}
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: It has a name only as a list of answers. */}
        <div
          id={`${own}list`}
          className="shell-everything__groups"
          role={finding && total ? "listbox" : undefined}
          aria-label={finding && total ? "Results" : undefined}
        >
          {groups.map((group) => {
            // A group of one is that entry: no heading over it and nothing to fold.
            const alone = !finding && group.entries.length === 1;
            const shut = !alone && folds && !opened.includes(group.id);
            return (
              <section
                key={group.id}
                className="shell-everything__group"
                data-group={group.id}
                data-shut={shut || undefined}
                data-alone={alone || undefined}
                role={finding ? "group" : undefined}
                aria-labelledby={finding ? `${own}${group.id}-name` : undefined}
              >
                {!alone && (
                  <h2
                    className="shell-everything__heading"
                    role={finding ? "presentation" : undefined}
                  >
                    {folds ? (
                      <button
                        type="button"
                        className="shell-everything__fold"
                        aria-expanded={!shut}
                        aria-controls={`${own}${group.id}`}
                        // The fold keeps the group's name; what it holds is read after it.
                        aria-describedby={
                          shut ? `${own}${group.id}-holds` : undefined
                        }
                        onClick={() => fold(group.id)}
                      >
                        <GroupName group={group} plus={level === "plus"} />
                        {shut && (
                          <Inside group={group} words={app === "dashboard"} />
                        )}
                        {shut && (
                          <span id={`${own}${group.id}-holds`} hidden>
                            {group.entries.map(({ name }) => name).join(", ")}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span id={`${own}${group.id}-name`}>
                        <GroupName group={group} plus={level === "plus"} />
                      </span>
                    )}
                  </h2>
                )}
                <ul
                  id={`${own}${group.id}`}
                  role={finding ? "presentation" : undefined}
                  hidden={shut}
                >
                  {group.entries.map((entry) => {
                    const index = answer++;
                    return (
                      <Row
                        key={entry.id}
                        entry={entry}
                        id={finding ? answerId(index) : undefined}
                        within={finding && !side ? group.name : undefined}
                        here={entry.id === here?.id}
                        open={entry === marked}
                        top={finding && index === active}
                        onPick={pick}
                      />
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
        {finding && !total && (
          <div className="shell-everything__none">
            <Empty
              poster
              action={
                <button
                  type="button"
                  className="shell-everything__again"
                  onClick={() => {
                    type("");
                    field.current?.focus();
                  }}
                >
                  Show everything
                </button>
              }
            >
              Nothing by that name
            </Empty>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </nav>
  );
}

function GroupName({ group, plus }: { group: Group; plus: boolean }) {
  return (
    <span className="shell-everything__title">
      {plus && group.id === "training" && <HoneMark plus size={18} />}
      {group.name}
    </span>
  );
}

/** What a shut group holds: its signs, each named on hover, or in an office its names. */
function Inside({ group, words }: { group: Group; words: boolean }) {
  return words ? (
    <span className="shell-everything__words" aria-hidden="true">
      {group.entries.map(({ id, name }) => (
        <span key={id}>{name}</span>
      ))}
    </span>
  ) : (
    <span className="shell-everything__signs" aria-hidden="true">
      {group.entries.slice(0, 5).map(({ id, sign, name }) => (
        <span key={id} title={name}>
          <PlaceSign sign={sign} name={name} size={20} />
        </span>
      ))}
    </span>
  );
}

/** The width and the field of the pane, seen for a moment in the middle of a change. */
function asItWas<Result>(element: HTMLElement, read: () => Result): Result {
  const find = element.querySelector<HTMLElement>(".shell-find");
  const { view } = element.dataset;
  element.dataset.view = "pane";
  if (find) find.dataset.view = "pane";
  const result = read();
  element.dataset.view = view;
  if (find) find.dataset.view = view;
  return result;
}
const paneWidth = (element: HTMLElement) =>
  asItWas(element, () => element.getBoundingClientRect().width);

/** The pane opens to the right over the whole screen, and its field grows into the words. */
function spread(element: HTMLElement) {
  const find = element.querySelector<HTMLElement>(".shell-find");
  const was = asItWas(element, () => ({
    width: element.getBoundingClientRect().width,
    find: find?.getBoundingClientRect(),
  }));
  move(
    element,
    { clipPath: getComputedStyle(element).clipPath },
    { from: { clipPath: asPane(was.width) }, ms: ACROSS.out },
  );
  if (!find || !was.find || element.dataset.calm !== undefined) return;
  const is = find.getBoundingClientRect();
  move(
    find,
    { translate: "0 0", scale: "1" },
    {
      from: {
        translate: `${was.find.left - is.left}px ${was.find.top - is.top}px`,
        scale: `${was.find.height / is.height}`,
      },
      ms: ACROSS.out,
    },
  );
}
