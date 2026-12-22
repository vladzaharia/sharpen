// When a worker is registered and removed. Every failure is silent: the app works without one.
import {
  MINIMUM_BUILD,
  MINIMUM_BUILD_HEADER,
} from "../../src/core/minimum-build.ts";
import { CACHE_PREFIX, pageApp, scopeOf, workerPath } from "./files.ts";

export function registerWorker() {
  const app = pageApp(new URL(location.href));
  if (!app || window.top !== window || !("serviceWorker" in navigator)) return;
  const register = async () => {
    const registration = await navigator.serviceWorker.register(
      workerPath(app),
      { scope: scopeOf(app) },
    );
    const worker =
      registration.installing ?? registration.waiting ?? registration.active;
    const rest = () => {
      if (worker?.state === "activated") worker.postMessage("media");
    };
    worker?.addEventListener("statechange", rest);
    rest();
  };
  const idle = () => {
    const run = () => void register().catch(() => {});
    if ("requestIdleCallback" in window) requestIdleCallback(run);
    else setTimeout(run, 1000);
  };
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
}

let replacing = false;
/** True once the server asked for a newer build than this page. */
export const beingReplaced = () => replacing;

/**
 * Reloads a page older than the API's minimum build, without the saved copy. True while it does;
 * it reloads once for each minimum, so a server ahead of its own page cannot loop.
 */
export async function replaceStalePage(headers: Headers) {
  const minimum = Number(headers.get(MINIMUM_BUILD_HEADER));
  if (!(minimum > MINIMUM_BUILD)) return false;
  const asked = "sharpen:reloaded-for-build";
  try {
    if (sessionStorage.getItem(asked) === String(minimum)) return false;
    sessionStorage.setItem(asked, String(minimum));
  } catch {
    return false;
  }
  replacing = true;
  await removeWorker();
  location.reload();
  return true;
}

/** Unregisters this origin's workers and deletes what they saved. */
export async function removeWorker() {
  try {
    for (const registration of (await navigator.serviceWorker?.getRegistrations()) ??
      [])
      await registration.unregister();
    for (const name of await caches.keys())
      if (name.startsWith(CACHE_PREFIX)) await caches.delete(name);
  } catch {
    // Storage that cannot be read holds nothing to remove.
  }
}
