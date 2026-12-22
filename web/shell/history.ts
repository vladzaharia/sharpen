import {
  createBrowserHistory,
  type HistoryLocation,
  type HistoryState,
  type RouterHistory,
} from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    layers?: Layers;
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
};

type Args = Parameters<Parameters<RouterHistory["subscribe"]>[0]>[0];
type Action = Args["action"];
type Blocker = Parameters<RouterHistory["block"]>[0];
type Options = Parameters<RouterHistory["push"]>[2];
/** Closes a layer. `false` says that it stays, because it is busy. */
export type Close = () => unknown;
export type Move = {
  /** Where the page now shown lies from the one before. */
  direction: "back" | "forward" | "same";
  /** The phone has already drawn this move itself, under the finger. */
  drawn: boolean;
};

export type ShellHistory = RouterHistory & {
  /** A layer opened. Call the answer as soon as it starts to close. */
  openLayer(close: Close): () => void;
  /** The router has drawn the page with this key. */
  arrived(page: string | undefined): void;
  /** Changes whenever another page takes the place of this one. */
  visit(): number;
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
  wait(ms: number, then: () => void): () => void;
};

/** Where the browser stands: a page, or a layer on it. */
type Spot = {
  index: number;
  page: string;
  ids: string[];
  ahead: boolean;
  /** As the router sees it: the page, without a word about layers. */
  location: HistoryLocation;
};
type Step =
  | { kind: "push" | "replace"; path: string; state?: HistoryState }
  | { kind: "go"; by: number; ignoreBlocker: boolean }
  | { kind: "return"; index: number };

/** A `go` without an answer must not hold up the next page for ever. */
const LOST = 1000;
/** Somebody presses Back while a layer closes itself: two steps are under way for one wish. Where
 * `go` is not exact, the second lands right after the first, sooner than anybody presses twice. */
const TOO_FAR = 60;

function spotOf(location: HistoryLocation): Spot {
  const { layers, ...state } = location.state;
  const index = state.__TSR_index;
  const page = layers?.page ?? state.__TSR_key ?? state.key ?? "";
  const ids = layers?.ids ?? [];
  return {
    index,
    page,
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
  to.page === from.page ||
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
]);
const hasOwnState = (state: HistoryState = {}) =>
  Object.entries(state).some(
    ([key, value]) => value !== undefined && !ROUTER_STATE.has(key),
  );

/** A link to the page it stands on is no step, as in any browser. The router does not notice it
 * once addresses are rewritten, as they are for each app's own host. */
const isHere = (
  { path, state }: { path: string; state?: HistoryState },
  { location }: Spot,
) =>
  path === location.href && !hasOwnState(state) && !hasOwnState(location.state);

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
  let writing = false;
  let asking = false;
  let planned = false;
  let going:
    | { to: number; own: boolean; allowed: boolean; stop: () => void }
    | undefined;
  /** Until when a further step back is one too many. */
  let guarded = 0;

  function write(
    kind: "push" | "replace",
    path: string,
    state: HistoryState | undefined,
  ) {
    writing = true;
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
    write(kind, from.location.href, {
      ...from.location.state,
      layers: { page: from.page, ids, ...(ahead && { ahead }) },
    });
  }

  function tell(action: Action, from: Spot) {
    const by = at.location.state.__TSR_index - from.location.state.__TSR_index;
    move = {
      direction:
        action.type === "REPLACE" || !by ? "same" : by > 0 ? "forward" : "back",
      drawn:
        action.type !== "PUSH" && action.type !== "REPLACE" && browser.drawn(),
    };
    for (const subscriber of [...subscribers])
      subscriber({ location: at.location, action });
  }

  function turn(action: Action, from: Spot) {
    open = [];
    arriving = true;
    visit++;
    tell(action, from);
  }

  /** From here on nothing is written until the browser stands on entry `to`. */
  function expect(to: number, own: boolean, allowed = false) {
    going?.stop();
    const stop = browser.wait(LOST, () => {
      going = undefined;
      const from = at;
      at = spotOf(base.location);
      if (!isSamePage(at, from)) turn({ type: "GO", index: 0 }, from);
      // The browser did not move. This entry becomes the page's own.
      else if (own && at.ids.length) mark("replace", from, []);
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
      const to = at.index + step.by - (step.by < 0 ? layers : 0);
      // Forward, or out of the app: nothing may answer.
      if (step.by > 0 || to < 0) browser.go(to - at.index);
      else leap(to, false, step.ignoreBlocker);
      return;
    }
    const { path, state } = step;
    const kind = step.kind === "push" && isHere(step, at) ? "again" : step.kind;
    const from = at;
    if (!layers || (kind === "push" && layers === 1)) {
      const push = kind === "push";
      write(push && !layers ? "push" : "replace", path, state);
      turn({ type: push ? "PUSH" : "REPLACE" }, from);
    } else if (
      kind === "replace" &&
      locationOf(path, {}, 0).pathname === at.location.pathname
    ) {
      write("replace", path, {
        ...state,
        layers: { page: crypto.randomUUID(), ids: at.ids, ahead: true },
      });
      tell({ type: "REPLACE" }, from);
    } else {
      steps.unshift(step);
      leap(at.index - layers, true);
    }
  }

  function proceed() {
    while (!going) {
      const step = steps.shift();
      if (!step) break;
      take(step);
    }
    plan();
  }

  /** Later in the same task, when everything that closes and opens together has done so. */
  function plan() {
    if (planned) return;
    planned = true;
    queueMicrotask(() => {
      planned = false;
      if (!going && !arriving) compare();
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

  async function objected(next: HistoryLocation, action: Action["type"]) {
    for (const { blockerFn } of blockers)
      if (
        await blockerFn({
          currentLocation: at.location,
          nextLocation: next,
          action,
        })
      )
        return true;
    return false;
  }

  function navigate(
    kind: "push" | "replace",
    path: string,
    state: HistoryState | undefined,
    options: Options,
  ) {
    const commit = () => {
      steps.push({ kind, path, state });
      proceed();
    };
    if (options?.ignoreBlocker || !blockers.length) return commit();
    const index = at.location.state.__TSR_index + (kind === "push" ? 1 : 0);
    void objected(
      locationOf(path, state ?? {}, index),
      kind === "push" ? "PUSH" : "REPLACE",
    ).then((stay) => {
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
  function hold(target: Spot, action: Action) {
    expect(at.index, true);
    browser.go(at.index - target.index);
    if (asking) return;
    asking = true;
    const { href, state } = target.location;
    void objected(target.location, action.type)
      .then((stay) => {
        if (stay) return;
        // A layer that opened meanwhile has cut off what lay ahead.
        steps.push(
          target.index > at.index
            ? { kind: "push", path: href, state }
            : { kind: "return", index: target.index },
        );
        proceed();
      })
      .finally(() => {
        asking = false;
      });
  }

  function land(action: Action) {
    const from = at;
    const spot = spotOf(base.location);
    const samePage = isSamePage(spot, from);

    const floor = going?.own
      ? going.to
      : !going && browser.now() < guarded
        ? from.index
        : undefined;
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

    if (samePage) {
      at = underWay ? { ...from, index: spot.index, ids: spot.ids } : spot;
      if (!underWay && from.ahead && spot.page !== from.page)
        mark("replace", from, spot.ids);
      move = { direction: "same", drawn: browser.drawn() };
      // Our own step takes away entries of layers that are closed already, and may pass one that is not.
      for (const id of own ? [] : [...from.ids].reverse()) {
        if (spot.ids.includes(id) || !open.includes(id)) continue;
        if (closes.get(id)?.() === false) break;
        open = open.filter((other) => other !== id);
      }
    } else if (blockers.length && !allowed && spot.index !== from.index) {
      return hold(spot, action);
    } else {
      at = spot;
      turn(action, from);
    }
    if (!underWay) proceed();
  }

  base.subscribe(({ action }) => {
    if (!writing) land(action);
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
      };
    },
    flush: base.flush,
    destroy: base.destroy,
    notify: (action) => tell(action, at),
    _getBlockers: () => blockers,
    _ignoreNextBeforeUnload: base._ignoreNextBeforeUnload,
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

export function browserHistory(): ShellHistory {
  let drawn = false;
  // Before the router's own listener, which reports the move.
  window.addEventListener("popstate", (event) => {
    drawn = event.hasUAVisualTransition === true;
  });
  return shellHistory(createBrowserHistory(), {
    ...("navigation" in window
      ? { go: goExactly, exact: true }
      : { go: (delta) => window.history.go(delta), exact: false }),
    drawn: () => drawn,
    now: () => performance.now(),
    wait(ms, then) {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    },
  });
}
