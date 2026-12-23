// When a worker is registered and removed. Every failure is silent: the app works without one.
import {
  MINIMUM_BUILD,
  MINIMUM_BUILD_HEADER,
} from "../../src/core/minimum-build.ts";
import { pageApp, scopeOf, workerPath } from "./files.ts";
import { isMetered } from "./fill.ts";

const CHECK_EVERY = 60 * 60_000;
type Line = Navigator & Parameters<typeof isMetered>[0];

export function registerWorker(fetching: () => number) {
  const app = pageApp(new URL(location.href));
  if (!app || window.top !== window || !("serviceWorker" in navigator)) return;
  let asked = false;
  const register = async () => {
    if (asked || removed) return;
    asked = true;
    const registration = await navigator.serviceWorker.register(
      workerPath(app),
      { scope: scopeOf(app) },
    );
    if (removed) {
      await registration.unregister();
      return;
    }
    const worker =
      registration.installing ?? registration.waiting ?? registration.active;
    const rest = () => {
      if (worker?.state === "activated")
        worker.postMessage(isMetered(navigator as Line) ? "files" : "media");
    };
    worker?.addEventListener("statechange", rest);
    rest();
    // An app that is resumed rather than loaded would keep its build for days.
    let looked = Date.now();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      const since = Date.now() - looked;
      // A clock turned back does not put the next look off.
      if (since >= 0 && since < CHECK_EVERY) return;
      looked = Date.now();
      void registration.update().catch(() => {});
    });
  };
  // One that could not be had is asked for again.
  const run = () =>
    void register().catch(() => {
      asked = false;
    });
  // A signal that comes back may not stay, and a page put away has nothing more to load.
  addEventListener("online", run);
  // A page that unloads turns hidden too: after signing out, that would bring the worker back.
  let leaving = false;
  addEventListener("pagehide", () => {
    leaving = true;
  });
  addEventListener("pageshow", () => {
    leaving = false;
  });
  const idle = () => {
    if ("requestIdleCallback" in window) requestIdleCallback(run);
    else setTimeout(run, 1000);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && !leaving) run();
  });
  // `load` comes before the app has its data, and saving every file would take the line from it.
  const settled = () => whenQuiet(fetching, idle);
  if (document.readyState === "complete") settled();
  else addEventListener("load", settled, { once: true });
}

/** How long nothing has to arrive, with no question open, for the first page to count as loaded. */
const QUIET_MS = 2000;
/** A page that never stops asking still gets its worker. */
const MOST_MS = 15_000;

function whenQuiet(fetching: () => number, then: () => void) {
  let done = false;
  let quiet: ReturnType<typeof setTimeout>;
  let arrivals: PerformanceObserver | undefined;
  const go = () => {
    if (done) return;
    done = true;
    clearTimeout(quiet);
    clearTimeout(most);
    arrivals?.disconnect();
    then();
  };
  const wait = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => (fetching() ? wait() : go()), QUIET_MS);
  };
  const most = setTimeout(go, MOST_MS);
  if (typeof PerformanceObserver === "function") {
    arrivals = new PerformanceObserver(wait);
    arrivals.observe({ type: "resource" });
  }
  wait();
}

let replacing = false;
/** True once the server asked for a newer build than this page. */
export const beingReplaced = () => replacing;

let attempt: Promise<boolean> | null = null;

/**
 * Reloads a page older than the API's minimum build, without the saved copy. True while it does;
 * it reloads once for each minimum, so a server ahead of its own page cannot loop.
 */
export function replaceStalePage(headers: Headers) {
  const minimum = Number(headers.get(MINIMUM_BUILD_HEADER));
  if (!(minimum > MINIMUM_BUILD)) return Promise.resolve(false);
  // Answers that arrive together share one attempt; a failed one is tried again later.
  attempt ??= replace(String(minimum)).then((reloading) => {
    if (!reloading) attempt = null;
    return reloading;
  });
  return attempt;
}

const REACH_MS = 4000;

/** Whether the page to reload can be had now; every answer waits for this. */
const reachable = () =>
  fetch(location.href, {
    cache: "no-store",
    signal: AbortSignal.timeout(REACH_MS),
  }).then(
    (response) =>
      response.ok &&
      /^text\/html\b/i.test(response.headers.get("Content-Type") ?? ""),
    () => false,
  );

async function replace(minimum: string) {
  const asked = "sharpen:reloaded-for-build";
  try {
    if (sessionStorage.getItem(asked) === minimum) return false;
    // Without the new page, removing the saved one would leave nothing to open.
    if (!(await reachable())) return false;
    sessionStorage.setItem(asked, minimum);
  } catch {
    return false;
  }
  replacing = true;
  await removeWorker();
  location.reload();
  return true;
}

/** Set by the removal: a page that is on its way out does not bring the worker back. */
let removed = false;

/** Unregisters this origin's workers and deletes every cache of the origin. */
export async function removeWorker() {
  removed = true;
  try {
    for (const registration of (await navigator.serviceWorker?.getRegistrations()) ??
      [])
      await registration.unregister();
    for (const name of await caches.keys()) await caches.delete(name);
  } catch {
    // Storage that cannot be read holds nothing to remove.
  }
}
