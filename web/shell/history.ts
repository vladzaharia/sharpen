import {
  createBrowserHistory,
  type HistoryLocation,
  type HistoryState,
  type RouterHistory,
} from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    layers?: Layers;
    /** A link in another page led here, so a place of the bar keeps its Back. */
    followed?: true;
    /** A sign-in link is being made where the address may not name the view. */
    linking?: true;
  }
}

/** What the entry of a layer remembers. */
type Layers = {
  /** The key the router knows the page under these layers by. */
  page: string;
  /** Lowest first, one entry each. An id is of one run of the app, so an entry never opens anything. */
  ids: string[];
  /** The page was replaced while a layer stood on it, so the entries below still hold its old address. */
  ahead?: true;
  /** The first page of the visit. Filters and sides change within one. */
  run?: string;
  /** The side of the entry before, of the same visit. Empty: the page without a side. */
  below?: string;
  /** The entry of the page itself, under the sides that were stepped to on it. */
  floor?: number;
};

/** The field that says what stands beside the page. Everything else in the address is the page. */
export const SIDE = "side";

type Args = Parameters<Parameters<RouterHistory["subscribe"]>[0]>[0];
type Action = Args["action"];
type Blocker = Parameters<RouterHistory["block"]>[0];
type Options = Parameters<RouterHistory["push"]>[2];
/** Closes a layer. `false` says that it stays, because it is busy. */
export type Close = () => unknown;
/** `to` is the side that would stand there, or "". */
export type Stays = (to: string) => boolean | Promise<boolean>;
export type Move = {
  /** Where the page now shown lies from the one before. */
  direction: "back" | "forward" | "same";
  /** The phone has already drawn this move itself, under the finger. */
  drawn: boolean;
};

export type ShellHistory = RouterHistory & {
  /** A layer opened. Call the answer as soon as it starts to close. */
  openLayer(close: Close): () => void;
  /** A link in the page was pressed. The page it leads to remembers that in its entry. */
  follow(): void;
  /** The router has drawn the page with this key. */
  arrived(page: string | undefined): void;
  /** Changes whenever another page takes the place of this one. */
  visit(): number;
  /** Takes the side away and leaves the page. It asks nothing: whoever closes it has asked. */
  closeSide(): void;
  /** A page's own Back: one step past every side of the page. `false` where nothing lies
   * before the page, so that the caller can name a place to go. */
  leavePage(): boolean;
  /** `stays` is asked before a step takes the side away or puts another in its place. `true`
   * keeps it. Without a question it answers at once, and the step is not held up. */
  guardSide(stays: Stays): () => void;
  lastMove(): Move;
};

/** What the history needs from a browser, so that tests can bring their own. */
export type Browser = {
  go(delta: number): void;
  /** `go` leads to one certain entry, wherever another step has led meanwhile. */
  exact: boolean;
  /** Whether the browser drew the running `popstate` itself. */
  drawn(): boolean;
  now(): number;
  /** Runs `then` now, or once it is clear that the page stays: a step back would call off a
   * reload or a link out of the app that has begun. */
  whenHere(then: () => void): void;
  /** The entry shown was written by somebody else, as a plain `#main` link does. */
  stateless(): boolean;
  /** Writes the state of the entry shown, and nothing else. */
  stamp(state: HistoryState): void;
  wait(ms: number, then: () => void): () => void;
};

/** Where the browser stands: a page, or a layer on it. */
type Spot = {
  index: number;
  page: string;
  run: string;
  side: string;
  below: string | undefined;
  floor: number | undefined;
  ids: string[];
  ahead: boolean;
  /** As the router sees it: the page, without a word about layers. */
  location: HistoryLocation;
};
type Step =
  | {
      kind: "push" | "replace";
      path: string;
      state?: HistoryState;
      followed?: boolean;
      /** Close went back, and nothing answered. */
      tried?: boolean;
    }
  | { kind: "go"; by: number; ignoreBlocker: boolean }
  /** `tried` going back, where nothing answered. */
  | { kind: "close"; tried?: boolean }
  | { kind: "return"; index: number };

/** A `go` without an answer must not hold up the next page for ever. */
const LOST = 1000;
/** For so long after that, its answer may still come. */
const LATE = 3000;
/** Somebody presses Back while a layer closes itself: two steps are under way for one wish. Where
 * `go` is not exact, the second lands right after the first, sooner than anybody presses twice. */
const TOO_FAR = 60;

const isSide = (field: string) =>
  field === SIDE || field.startsWith(`${SIDE}=`);
const fieldsOf = (search: string) =>
  search.replace(/^\?/, "").split("&").filter(Boolean);
/** What stands beside the page at this address, as it is written there. */
const sideOf = (path: string) =>
  fieldsOf(new URL(path, "http://page").search)
    .find(isSide)
    ?.slice(SIDE.length + 1) ?? "";
/** That side as it is read, without the address's own writing. */
const plain = (side: string) =>
  new URLSearchParams(`${SIDE}=${side}`).get(SIDE) ?? "";
/** The same page with another side, or none. */
function withSide(path: string, side: string) {
  const [, page = "", search = "", hash = ""] =
    /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(path) ?? [];
  const fields = fieldsOf(search).filter((field) => !isSide(field));
  if (side) fields.push(`${SIDE}=${side}`);
  return `${page}${fields.length ? `?${fields.join("&")}` : ""}${hash}`;
}
/** Whether two addresses show the same page, whatever stands beside it. A `#` is a point of it. */
export function isSamePlace(one: string, other: string) {
  const place = (path: string) => {
    const { origin, pathname, searchParams } = new URL(path, "http://page");
    searchParams.delete(SIDE);
    // The order of the fields says nothing. One written twice keeps its own.
    searchParams.sort();
    return `${origin}${pathname}?${searchParams}`;
  };
  return place(one) === place(other);
}
/** The same page, and something else beside it. */
const isAside = (path: string, { location, side }: Spot) =>
  sideOf(path) !== side && isSamePlace(path, location.href);

function spotOf(location: HistoryLocation): Spot {
  const { layers, ...state } = location.state;
  const index = state.__TSR_index;
  const page = layers?.page ?? state.__TSR_key ?? state.key ?? "";
  const ids = layers?.ids ?? [];
  return {
    index,
    page,
    run: layers?.run ?? page,
    side: sideOf(location.href),
    below: layers?.below,
    floor: layers?.floor,
    ids,
    ahead: layers?.ahead ?? false,
    location: {
      ...location,
      state: {
        ...state,
        key: page,
        __TSR_key: page,
        __TSR_index: index - ids.length,
      },
    },
  };
}

/** Layers stand right above their page, one step each. */
const isSamePage = (to: Spot, from: Spot) =>
  (to.page === from.page && to.side === from.side) ||
  (from.ahead &&
    to.index <= from.index &&
    to.index >= from.index - from.ids.length);

function locationOf(path: string, state: HistoryState, index: number) {
  const { pathname, search, hash } = new URL(path, "http://page");
  return {
    href: path,
    pathname,
    search,
    hash,
    state: { ...state, __TSR_index: index },
  } satisfies HistoryLocation;
}

const ROUTER_STATE = new Set([
  "key",
  "__TSR_key",
  "__TSR_index",
  "__hashScrollIntoViewOptions",
  // How the entry was reached, not something the page put there.
  "followed",
]);
/** What the page itself put in its entry. */
const ownState = (state: HistoryState = {}) =>
  JSON.stringify(
    Object.entries(state).filter(
      ([key, value]) => value !== undefined && !ROUTER_STATE.has(key),
    ),
  );
const NO_STATE = ownState();

/** A link to the page it stands on is no step, as in any browser. The router does not notice it
 * once addresses are rewritten, as they are for each app's own host. */
const isHere = (
  { path, state }: { path: string; state?: HistoryState },
  { location }: Spot,
) =>
  path === location.href &&
  ownState(state) === NO_STATE &&
  ownState(location.state) === NO_STATE;

/** Two entries of one page that differ in the `#` or the side alone: nothing is left behind
 * between them. */
const isSameView = ({ location: to }: Spot, { location: from }: Spot) =>
  isSamePlace(to.href, from.href) &&
  ownState(to.state) === ownState(from.state);

/** Whether the page can be written where the browser stands. An entry whose page holds an old
 * address has to be left first, so that the page gets its new one. */
const fits = (kind: "push" | "replace" | "again", { ids, ahead }: Spot) =>
  !ids.length || (kind === "push" && ids.length === 1 && !ahead);

/**
 * The router's history with one entry for each open layer. The router and every caller see
 * pages only: a layer has no key, no index and no load of its own.
 *
 * `go` takes effect later. While one is under way nothing is written: pages wait in `steps`,
 * and layers are compared with the entries once it has landed.
 */
export function shellHistory(
  base: RouterHistory,
  browser: Browser,
): ShellHistory {
  const run = crypto.randomUUID();
  const subscribers: RouterHistory["subscribers"] = new Set();
  const closes = new Map<string, Close>();
  const steps: Step[] = [];
  let blockers: Blocker[] = [];
  let count = 0;
  let visit = 0;
  let move: Move = { direction: "same", drawn: false };
  let at = spotOf(base.location);
  /** Layers that want an entry, lowest first. */
  let open: string[] = [];
  /** A layer that opens while its page arrives belongs to it: Back leaves both. */
  let arriving = true;
  /** While a press on a link of the page is being handled. */
  let following = false;
  let writing = false;
  let asking = false;
  let questions = 0;
  let guard: Stays | undefined;
  /** A step of the side that waits for the open layers to close, and the one that did not. */
  let waiting: { step: Step; for?: string; stop?: () => void } | undefined;
  let planned = false;
  let going:
    | { to: number; own: boolean; allowed: boolean; stop: () => void }
    | undefined;
  /** Until when a further step back is one too many. */
  let guarded = 0;
  let writes = 0;
  /** A step that was given up. If more was written since, its landing is undone. */
  let late: { to: number; until: number; writes: number } | undefined;

  function write(
    kind: "push" | "replace",
    path: string,
    state: HistoryState | undefined,
  ) {
    writing = true;
    writes++;
    try {
      base[kind](path, state, { ignoreBlocker: true });
      // The router's history collects writes until the next microtask and would make one of two pushes.
      base.flush();
    } finally {
      writing = false;
    }
    at = spotOf(base.location);
  }

  function mark(kind: "push" | "replace", from: Spot, ids: string[]) {
    const ahead = from.ahead && ids.length > 0;
    const { page, run, below, floor } = from;
    write(kind, from.location.href, {
      ...from.location.state,
      layers: { page, ids, run, below, floor, ...(ahead && { ahead }) },
    });
  }

  /** The page's own address and state, with `side` beside it. The router sees the page it has,
   * so its reading place, its unsaved words and late answers stay valid. */
  function writeSide(
    kind: "push" | "replace",
    from: Spot,
    { side, below, floor, ids }: Pick<Spot, "side" | "below" | "floor" | "ids">,
    path = withSide(from.location.href, side),
    state?: HistoryState,
  ) {
    const { page, run, ahead } = from;
    write(kind, path, {
      ...from.location.state,
      ...state,
      followed: from.location.state.followed,
      // The page stays where it is read, also under an address with a `#`.
      __hashScrollIntoViewOptions: false,
      layers: {
        page,
        ids,
        run,
        below,
        floor,
        ...(ids.length && ahead && { ahead }),
      },
    });
  }

  function tell(action: Action, from: Spot) {
    const by = at.location.state.__TSR_index - from.location.state.__TSR_index;
    move = {
      direction:
        action.type === "REPLACE" || !by || at.run === from.run
          ? "same"
          : by > 0
            ? "forward"
            : "back",
      drawn:
        action.type !== "PUSH" && action.type !== "REPLACE" && browser.drawn(),
    };
    for (const subscriber of [...subscribers])
      subscriber({ location: at.location, action });
  }

  function forget() {
    waiting?.stop?.();
    waiting = undefined;
  }

  function turn(action: Action, from: Spot) {
    forget();
    open = [];
    arriving = true;
    asking = false;
    visit++;
    tell(action, from);
  }

  /** The browser stands on another entry of this visit. The page goes on as it is, and takes
   * from the entry only what stands beside it. */
  function goBeside(spot: Spot, action: Action) {
    const from = at;
    writeSide("replace", from, spot);
    tell(action, from);
  }

  /** From here on nothing is written until the browser stands on entry `to`. */
  function expect(to: number, own: boolean, allowed = false) {
    going?.stop();
    const stop = browser.wait(LOST, () => {
      going = undefined;
      const from = at;
      at = spotOf(base.location);
      if (!isSamePage(at, from)) {
        const lost: Action = { type: "GO", index: 0 };
        if (at.run === from.run) {
          const spot = at;
          at = from;
          goBeside(spot, lost);
        } else turn(lost, from);
      }
      // The browser did not move. The next page takes this entry, or it becomes the page's own.
      else if (own && at.ids.length) {
        const next = steps[0];
        if (next?.kind !== "push" || !fits("push", at))
          mark("replace", from, []);
      }
      late = { to, until: browser.now() + LATE, writes };
      proceed();
    });
    going = { to, own, allowed, stop };
  }

  function leap(to: number, own: boolean, allowed = false) {
    expect(to, own, allowed);
    browser.go(to - at.index);
  }

  function take(step: Step) {
    const layers = at.ids.length;
    if (step.kind === "return") {
      if (step.index !== at.index) leap(step.index, false, true);
      return;
    }
    if (step.kind === "go") {
      if (at.ahead && step.by < 0) {
        steps.unshift(step);
        return leap(at.index - layers, true);
      }
      const to = at.index + step.by - (step.by < 0 ? layers : 0);
      // Forward, or out of the app: nothing may answer.
      if (step.by > 0 || to < 0) browser.go(to - at.index);
      else leap(to, false, step.ignoreBlocker);
      return;
    }
    if (step.kind === "close") {
      if (!at.side) return;
      if (open.length) {
        waiting = { step };
        return;
      }
      if (at.below === "" && !step.tried) {
        steps.unshift({ kind: "close", tried: true });
        return leap(at.index - layers - 1, true, true);
      }
      return take({
        kind: "replace",
        path: withSide(at.location.href, ""),
        tried: step.tried,
      });
    }
    const { path } = step;
    const side = sideOf(path);
    if (isAside(path, at)) {
      const inPlace = step.kind === "replace";
      // A step inside the side leaves alone what stands over it.
      const inside =
        inPlace &&
        plain(side).split("/", 1)[0] === plain(at.side).split("/", 1)[0];
      if (open.length && !inside) {
        waiting = { step };
        return;
      }
      // The page alone, right below this entry: a step to it closes the side. Written in place it
      // would lie there twice, and one Back would do nothing.
      if (
        !side &&
        at.below === "" &&
        !step.tried &&
        new URL(path, "http://page").hash === at.location.hash &&
        (!inPlace || ownState(step.state) === NO_STATE)
      )
        return take({ kind: "close" });
      const from = at;
      if (!inPlace && fits("push", at))
        writeSide(
          layers ? "replace" : "push",
          from,
          {
            side,
            below: from.side,
            floor: from.floor ?? from.index - layers,
            ids: [],
          },
          path,
          step.state,
        );
      else if (inPlace && (!layers || inside)) {
        // The entry of the side under its layer still holds the old one.
        if (layers) from.ahead = true;
        writeSide(
          "replace",
          from,
          { side, below: from.below, floor: from.floor, ids: from.ids },
          path,
          step.state,
        );
      } else {
        steps.unshift(step);
        return leap(at.index - layers, true);
      }
      return tell({ type: inPlace ? "REPLACE" : "PUSH" }, from);
    }
    // Only another page is reached anew. What stays on a page keeps how that page was reached.
    const elsewhere = locationOf(path, {}, 0).pathname !== at.location.pathname;
    const followed =
      elsewhere && step.kind === "push"
        ? step.followed
        : at.location.state.followed;
    const state = { ...step.state, followed: followed || undefined };
    const kind = step.kind === "push" && isHere(step, at) ? "again" : step.kind;
    const from = at;
    const { run, below, floor } = at;
    // A filter is the same visit. Entries with another side take it over when they are reached.
    const stays = kind !== "push" && !elsewhere && side === at.side;
    if (fits(kind, at)) {
      const push = kind === "push";
      write(push && !layers ? "push" : "replace", path, {
        ...state,
        ...(stays && {
          layers: {
            page: crypto.randomUUID(),
            ids: [],
            run,
            below,
            floor,
          },
        }),
      });
      turn({ type: push ? "PUSH" : "REPLACE" }, from);
    } else if (kind === "replace" && !elsewhere) {
      write("replace", path, {
        ...state,
        layers: {
          page: crypto.randomUUID(),
          ids: at.ids,
          ahead: true,
          ...(stays && { run, below, floor }),
        },
      });
      tell({ type: "REPLACE" }, from);
    } else {
      steps.unshift(step);
      leap(at.index - layers, true);
    }
  }

  function proceed() {
    // A step that waits for a question gives way to the next. Before that, it is first in line.
    while (!going && (!waiting || waiting.for)) {
      const step = steps.shift();
      if (!step) break;
      forget();
      take(step);
    }
    plan();
  }

  /** One thing stands above the page at a time: before the side changes, the open layers close,
   * the top one first. One with unsaved words asks in a layer of its own, and the step waits. */
  function clear() {
    if (!waiting) return;
    const asked = waiting.for === undefined ? -1 : open.indexOf(waiting.for);
    if (asked >= 0) {
      // Its question is gone and it is still here: the words are kept.
      if (waiting.stop === undefined && asked === open.length - 1) forget();
      else if (asked < open.length - 1) {
        waiting.stop?.();
        waiting.stop = undefined;
      }
      return;
    }
    waiting.stop?.();
    for (const id of [...open].reverse()) {
      if (!open.includes(id)) continue;
      if (closes.get(id)?.() === false) {
        const own = waiting;
        own.for = id;
        // Busy, or a question that is still on its way.
        own.stop = browser.wait(LOST, () => {
          if (waiting === own) waiting = undefined;
        });
        return clear();
      }
      open = open.filter((other) => other !== id);
    }
    const { step } = waiting;
    waiting = undefined;
    steps.unshift(step);
    proceed();
  }

  /** Later in the same task, when everything that closes and opens together has done so. */
  function plan() {
    if (planned) return;
    planned = true;
    queueMicrotask(() => {
      planned = false;
      browser.whenHere(() => {
        if (going || arriving) return;
        clear();
        if (!going) compare();
      });
    });
  }

  /** Give every open layer its entry, and take away the entries of closed ones. */
  function compare() {
    let same = 0;
    while (same < at.ids.length && at.ids[same] === open[same]) same++;
    const closed = at.ids.length - same;
    const missing = open.length - same;
    const spare = closed - (closed && missing ? 1 : 0);
    if (spare) return leap(at.index - spare, true);
    for (let n = same + 1; n <= open.length; n++)
      mark(closed && n === same + 1 ? "replace" : "push", at, open.slice(0, n));
  }

  /** The page's words are at stake when the page goes, the side's when the side does. */
  async function objected(next: HistoryLocation, action: Action["type"]) {
    for (const { blockerFn } of isAside(next.href, at) ? [] : blockers)
      if (
        await blockerFn({
          currentLocation: at.location,
          nextLocation: next,
          action,
        })
      )
        return true;
    const side = sideOf(next.href);
    return guard && at.side && side !== at.side ? guard(plain(side)) : false;
  }

  function navigate(
    kind: "push" | "replace",
    path: string,
    state: HistoryState | undefined,
    options: Options,
  ) {
    const followed = following;
    const commit = () => {
      steps.push({ kind, path, state, followed });
      proceed();
    };
    const aside = isAside(path, at);
    const index = at.location.state.__TSR_index + (kind === "push" ? 1 : 0);
    const answer =
      !options?.ignoreBlocker &&
      (aside || !blockers.length
        ? !!at.side && sideOf(path) !== at.side && guard?.(plain(sideOf(path)))
        : objected(
            locationOf(path, state ?? {}, index),
            kind === "push" ? "PUSH" : "REPLACE",
          ));
    if (!answer) return commit();
    void Promise.resolve(answer).then((stay) => {
      if (!stay) commit();
    });
  }

  function travel(by: number, options: Options) {
    if (!by) return base.go(0);
    const ignoreBlocker = options?.ignoreBlocker ?? false;
    steps.push({ kind: "go", by, ignoreBlocker });
    proceed();
  }

  /** Go back to where the question is asked: its dialog is a layer and needs its page under it. */
  function hold(
    target: Spot,
    action: Action,
    answer = () => objected(target.location, action.type),
  ) {
    expect(at.index, true);
    browser.go(at.index - target.index);
    if (asking) return;
    asking = true;
    const question = ++questions;
    const asked = visit;
    const { href, state } = target.location;
    void answer()
      .then((stay) => {
        // An answer counts for the latest question, and on the page where it was asked.
        if (stay || question !== questions || visit !== asked) return;
        // A layer that opened meanwhile has cut off what lay ahead.
        steps.push(
          target.index > at.index - at.ids.length
            ? { kind: "push", path: href, state, followed: state.followed }
            : { kind: "return", index: target.index },
        );
        proceed();
      })
      .finally(() => {
        if (question === questions) asking = false;
      });
  }

  /** An entry without state gets a key and an index, or it would be another page at every look. */
  function adopt(action: Action) {
    const from = at;
    const { page, ids, ahead, run, below, floor } = from;
    // The same link pressed twice writes over its own entry.
    const same =
      action.type === "REPLACE" || base.location.href === from.location.href;
    const key = crypto.randomUUID();
    writing = true;
    try {
      browser.stamp({
        ...(action.type !== "PUSH" && from.location.state),
        followed: from.location.state.followed,
        key,
        __TSR_key: key,
        __TSR_index: from.index + (same ? 0 : 1),
        ...(same && {
          layers: { page, ids, run, below, floor, ...(ahead && { ahead }) },
        }),
      } as HistoryState);
    } finally {
      writing = false;
    }
    writes++;
    at = spotOf(base.location);
    if (!same || at.location.href !== from.location.href)
      turn({ type: same ? "REPLACE" : "PUSH" }, from);
    plan();
  }

  function land(action: Action) {
    const from = at;
    const spot = spotOf(base.location);
    const samePage = isSamePage(spot, from);
    const sameVisit = samePage || spot.run === from.run;

    const now = browser.now();
    const tooLate =
      late?.to === spot.index && now < late.until && writes !== late.writes;
    const floor = going
      ? going.own
        ? going.to
        : undefined
      : tooLate || now < guarded
        ? from.index
        : undefined;
    if (late?.to === spot.index) late = undefined;
    if (floor !== undefined && spot.index < floor) {
      guarded = 0;
      expect(floor, true);
      browser.go(floor - spot.index);
      return;
    }
    const { own = false, allowed = false } = going ?? {};
    const underWay = going && own && samePage && spot.index > going.to;
    if (going && !underWay) {
      going.stop();
      if (own && !browser.exact) guarded = browser.now() + TOO_FAR;
      going = undefined;
    }

    const asksSide =
      !allowed && !!guard && !!from.side && spot.side !== from.side;
    if (sameVisit) {
      if (samePage) {
        at = underWay ? { ...from, index: spot.index, ids: spot.ids } : spot;
        if (
          !underWay &&
          from.ahead &&
          (spot.page !== from.page || spot.side !== from.side)
        )
          mark("replace", from, spot.ids);
        move = { direction: "same", drawn: browser.drawn() };
      } else {
        const answer = asksSide && (asking || guard?.(plain(spot.side)));
        if (answer) {
          const href = withSide(from.location.href, spot.side);
          const location = { ...from.location, href };
          return hold({ ...spot, location }, action, async () => answer);
        }
        goBeside(spot, action);
      }
      // Our own step takes away entries of layers that are closed already, and may pass one that is not.
      for (const id of own ? [] : [...from.ids].reverse()) {
        if (spot.ids.includes(id) || !open.includes(id)) continue;
        if (closes.get(id)?.() === false) {
          // Its entry still lies ahead. A new one would come without a press, and browsers pass over the page under such an entry on Back.
          leap(
            from.index - from.ids.length + from.ids.indexOf(id) + 1,
            true,
            true,
          );
          break;
        }
        open = open.filter((other) => other !== id);
      }
    } else if (
      spot.index !== from.index &&
      (asksSide || (blockers.length > 0 && !allowed && !isSameView(spot, from)))
    ) {
      return hold(spot, action);
    } else {
      at = spot;
      turn(action, from);
    }
    if (!underWay) proceed();
  }

  base.subscribe(({ action }) => {
    if (writing) return;
    if (browser.stateless()) adopt(action);
    else land(action);
  });

  return {
    get location() {
      return at.location;
    },
    get length() {
      return base.length;
    },
    subscribers,
    subscribe(subscriber) {
      subscribers.add(subscriber);
      return () => {
        subscribers.delete(subscriber);
      };
    },
    push: (path, state, options) => navigate("push", path, state, options),
    replace: (path, state, options) =>
      navigate("replace", path, state, options),
    go: travel,
    back: (options) => travel(-1, options),
    forward: (options) => travel(1, options),
    canGoBack: () => at.location.state.__TSR_index !== 0,
    createHref: base.createHref,
    block(blocker) {
      blockers = [...blockers, blocker];
      // The base asks only before the document unloads. Everything else is asked here.
      const release = base.block({
        blockerFn: () => false,
        enableBeforeUnload: blocker.enableBeforeUnload,
      });
      return () => {
        blockers = blockers.filter((other) => other !== blocker);
        release();
        const left = blockers.length;
        // `useBlocker` registers anew on many renders. Gone for good, it may never answer.
        queueMicrotask(() => {
          if (blockers.length <= left) asking = false;
        });
      };
    },
    flush: base.flush,
    destroy: base.destroy,
    notify: (action) => tell(action, at),
    _getBlockers: () => blockers,
    _ignoreNextBeforeUnload: base._ignoreNextBeforeUnload,
    follow() {
      following = true;
      browser.wait(0, () => {
        following = false;
      });
    },
    openLayer(close) {
      const id = `${run}.${++count}`;
      closes.set(id, close);
      if (!arriving) open.push(id);
      plan();
      return () => {
        closes.delete(id);
        if (!open.includes(id)) return;
        open = open.filter((other) => other !== id);
        plan();
      };
    },
    arrived(page) {
      if (page !== at.page) return;
      arriving = false;
      plan();
    },
    visit: () => visit,
    closeSide() {
      steps.push({ kind: "close" });
      proceed();
    },
    leavePage() {
      const page = at.floor ?? at.index - at.ids.length;
      if (!page) return false;
      // The landing asks about unsaved words, as for any step that leaves them.
      travel(page - 1 - (at.index - at.ids.length), undefined);
      return true;
    },
    guardSide(stays) {
      guard = stays;
      return () => {
        if (guard !== stays) return;
        guard = undefined;
        // Gone for good, it may never answer.
        queueMicrotask(() => {
          if (!guard) asking = false;
        });
      };
    },
    lastMove: () => move,
  };
}

/** `go` to the entry that lies there now. Safari before 26.2 knows only the plain step. */
function goExactly(delta: number) {
  const { navigation } = window;
  const index = navigation.currentEntry?.index;
  const entry =
    index === undefined ? undefined : navigation.entries()[index + delta];
  if (!entry) return window.history.go(delta);
  const { committed, finished } = navigation.traverseTo(entry.key);
  // Another move came first. `popstate` tells where that one led.
  committed?.catch(() => {});
  finished?.catch(() => {});
}

/** Set from when the page starts to go until somebody is seen on it again. */
let leaving = false;
const held: (() => void)[] = [];
const stay = () => {
  leaving = false;
  for (const then of held.splice(0)) then();
};
export function whenHere(then: () => void) {
  if (leaving) held.push(then);
  else then();
}
/** Goes to another document. Safari on iOS says nothing before it leaves, so
 * whoever may do so right after a layer closed goes this way. */
export function leave(href: string, how: "assign" | "replace" = "assign") {
  leaving = true;
  location[how](href);
}

let ofPage: ShellHistory | undefined;

/** One for a page, whoever asks. A second one would read the first one's writes as moves and
 * write its own old address over them. */
export function browserHistory(): ShellHistory {
  if (!ofPage) ofPage = make();
  return ofPage;
}

function make(): ShellHistory {
  let drawn = false;
  // Before the router's own listener, which reports the move.
  window.addEventListener("popstate", (event) => {
    drawn = event.hasUAVisualTransition === true;
  });
  window.addEventListener("beforeunload", () => {
    leaving = true;
  });
  window.addEventListener("pageshow", stay);
  // A download, or "Stay" in the browser's question: the person goes on here.
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, () => leaving && stay(), true);
  return shellHistory(createBrowserHistory(), {
    ...("navigation" in window
      ? { go: goExactly, exact: true }
      : { go: (delta) => window.history.go(delta), exact: false }),
    drawn: () => drawn,
    now: () => performance.now(),
    whenHere,
    stateless: () => !window.history.state?.__TSR_key,
    stamp: (state) => window.history.replaceState(state, ""),
    wait(ms, then) {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    },
  });
}
