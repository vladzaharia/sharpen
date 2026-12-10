import type { LocationRewrite } from "@tanstack/react-router";
import { APP_NAMES } from "../src/core/app-names";
import {
  authUrl,
  type HostRole,
  hostMode,
  hostRole,
  internalPath,
  legacyAppRole,
  oauthStartHost,
  originOf,
  ownerOf,
  PAGE_HOSTS,
  publicUrl,
} from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";

/** The address of an internal path for a link that leaves this page (a link out of the Activity, or to another app). */
export const appHref = (
  path: string,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
) => publicUrl(path, CANONICAL_ORIGIN, hosts);

/**
 * The router's rewrite between the address bar and the internal path. It is
 * off in single-host mode, in the Activity, and while the apex owns every page,
 * so today the router behaves exactly as without it. An installed window on the
 * apex keeps the legacy app paths where they are, so its links stay in scope.
 */
export function hostRewrite(
  url: URL,
  embedded: boolean,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
  installed = false,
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
      if (
        installed &&
        hostRole(from.hostname) === "apex" &&
        legacyAppRole(from.pathname)
      )
        return from;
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
  if (hostMode(location.hostname) === "single")
    return `/signin?next=${encodeURIComponent(next)}`;
  // An installed window signs in where it is only when the server starts that sign-in on this very host.
  if (installed && role && oauthStartHost(role) === role)
    return `/auth/discord?next=${encodeURIComponent(next)}`;
  if (!hosts.has("auth")) return `/signin?next=${encodeURIComponent(next)}`;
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
  const role = legacyAppRole(url.pathname);
  if (!role || !hosts.has(role)) return null;
  const target = new URL(
    publicUrl(`${url.pathname}${url.search}${url.hash}`, url.origin, hosts),
  );
  return target.href === url.href ? null : target;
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
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): LegacyNotice {
  const url = new URL(href);
  const target = embedded ? null : legacyAppUrl(url, hosts);
  const role = target && legacyAppRole(url.pathname);
  if (!target || !role) return { action: "none" };
  if (!installed) return { action: "redirect", target };
  const name =
    role in APP_NAMES ? APP_NAMES[role as keyof typeof APP_NAMES] : undefined;
  return name ? { action: "notice", target, name } : { action: "none" };
}

/** An installed window (the home-screen app), not a browser tab. */
export const installedWindow = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
