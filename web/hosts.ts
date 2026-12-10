import type { LocationRewrite } from "@tanstack/react-router";
import {
  authUrl,
  type HostRole,
  hostMode,
  hostRole,
  internalPath,
  originOf,
  ownerOf,
  PAGE_HOSTS,
  publicUrl,
} from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";

/** Roles that run their own sign-in: an installed window on one signs in where it is. */
const OWN_SIGN_IN: ReadonlySet<HostRole> = new Set([
  "apex",
  "gameday",
  "player",
  "sharpening",
]);

/** The address of an internal path for a link that leaves this page (a link out of the Activity, or to another app). */
export const appHref = (
  path: string,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
) => publicUrl(path, CANONICAL_ORIGIN, hosts);

/**
 * The router's rewrite between the address bar and the internal path. It is
 * off in single-host mode, in the Activity, and while the apex owns every page,
 * so today the router behaves exactly as without it.
 */
export function hostRewrite(
  url: URL,
  embedded: boolean,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): LocationRewrite | undefined {
  if (embedded || hostMode(url.hostname) === "single") return undefined;
  if (![...hosts].some((role) => role !== "apex")) return undefined;
  return {
    input: ({ url: from }) => {
      const role = hostRole(from.hostname);
      if (!role || !hosts.has(role)) return from;
      const next = new URL(from);
      next.pathname = internalPath(from);
      return next;
    },
    output: ({ url: from }) => {
      const full = `${from.pathname}${from.search}${from.hash}`;
      const target = new URL(publicUrl(full, from.origin, hosts));
      // A path the host cannot map back keeps its internal form on its owner.
      if (internalPath(target) === from.pathname) return target;
      const owner = hosts.has(ownerOf(from.pathname))
        ? ownerOf(from.pathname)
        : "apex";
      return new URL(`${originOf(from.origin, owner)}${full}`);
    },
  };
}

/** Where a signed-out person goes to sign in, by the window they are in. */
export function signInHref(
  next: string,
  location: { origin: string; hostname: string },
  installed: boolean,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): string {
  const role = hostRole(location.hostname);
  if (hostMode(location.hostname) === "single" || !hosts.has("auth"))
    return `/signin?next=${encodeURIComponent(next)}`;
  if (installed && role && OWN_SIGN_IN.has(role))
    return `/auth/discord?next=${encodeURIComponent(next)}`;
  return authUrl(location.origin, next);
}

/** Where a person lands after signing out: the auth host once it serves, else the home page. */
export function signedOutHref(
  location: { origin: string; hostname: string },
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): string {
  if (hostMode(location.hostname) === "single" || !hosts.has("auth"))
    return "/";
  return `${originOf(location.origin, "auth")}/`;
}

/** The new address of an app opened at its old path on the apex, once its host serves pages. */
export function legacyAppUrl(
  url: URL,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): URL | null {
  if (hostRole(url.hostname) !== "apex" || hostMode(url.hostname) === "single")
    return null;
  if (!/^\/apps\/(?:gameday|sharpening)(?:\/|$)/.test(url.pathname))
    return null;
  if (!hosts.has(ownerOf(url.pathname))) return null;
  return new URL(
    publicUrl(`${url.pathname}${url.search}${url.hash}`, url.origin, hosts),
  );
}

/** An installed window (the home-screen app), not a browser tab. */
export const installedWindow = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
