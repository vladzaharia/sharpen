import type { LocationRewrite } from "@tanstack/react-router";
import { APP_NAMES } from "../src/core/app-names";
import {
  authUrl,
  hostMode,
  hostRole,
  internalPath,
  legacyAppRole,
  originOf,
  publicUrl,
} from "../src/hosts";

/** Map the address bar to the router's internal paths. Installed apex apps keep in-scope links on the apex. */
export function hostRewrite(
  url: URL,
  embedded: boolean,
  installed = false,
): LocationRewrite | undefined {
  if (embedded || hostMode(url.hostname) === "single") return undefined;
  return {
    input: ({ url: from }) => {
      const next = new URL(from);
      next.pathname = internalPath(from);
      return next;
    },
    output: ({ url: from }) => {
      const full = `${from.pathname}${from.search}${from.hash}`;
      if (
        installed &&
        hostRole(from.hostname) === "apex" &&
        legacyAppRole(from.pathname)
      )
        return from;
      const target = new URL(publicUrl(full, from.origin));
      // Keep in-app navigation on the origin that owns this install’s offline work.
      if (hostRole(from.hostname) === hostRole(target.hostname))
        target.host = from.host;
      // A path the host cannot map back keeps its internal form on its owner.
      if (internalPath(target) === from.pathname) return target;
      return new URL(`${target.origin}${full}`);
    },
  };
}

/** Where a signed-out person goes to sign in: the auth host, installed window or not. */
export function signInHref(
  next: string,
  location: { origin: string; hostname: string },
): string {
  if (hostMode(location.hostname) === "single")
    return `/signin?next=${encodeURIComponent(next)}`;
  return authUrl(location.origin, next);
}

/** Where a person lands after signing out: the auth host, or the local home page in single-host mode. */
export function signedOutHref(location: {
  origin: string;
  hostname: string;
}): string {
  if (hostMode(location.hostname) === "single") return "/";
  return `${originOf(location.origin, "auth")}/`;
}

/** What a page opened at an app's old apex path does: a browser tab moves to the app's host, an installed window stays and shows the new address. */
export type LegacyNotice =
  | { action: "none" }
  | { action: "redirect"; target: URL }
  | { action: "notice"; target: URL; name: string };

export function legacyNotice(
  href: string,
  embedded: boolean,
  installed: boolean,
): LegacyNotice {
  const url = new URL(href);
  if (
    embedded ||
    hostMode(url.hostname) === "single" ||
    hostRole(url.hostname) !== "apex"
  )
    return { action: "none" };
  const role = legacyAppRole(url.pathname);
  if (!role) return { action: "none" };
  const target = new URL(
    publicUrl(`${url.pathname}${url.search}${url.hash}`, url.origin),
  );
  return installed
    ? { action: "notice", target, name: APP_NAMES[role] }
    : { action: "redirect", target };
}

/** An installed window (the home-screen app), not a browser tab. */
export const installedWindow = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
