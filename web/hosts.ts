import type { LocationRewrite } from "@tanstack/react-router";
import {
  installFor,
  manifestPath,
  PINNED_ACCOUNT,
  PINNED_HOME,
  productForHost,
} from "../src/core/app-head";
import { APP_NAMES } from "../src/core/app-names";
import { nativeClient } from "../src/core/native-client";
import {
  authUrl,
  hostMode,
  hostRole,
  internalPath,
  legacyAppRole,
  originOf,
  ownerOf,
  publicUrl,
} from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";

/** Map the address bar to the router's internal paths. Installed apex apps keep in-scope links on the apex. */
export function hostRewrite(
  url: URL,
  embedded: boolean,
  installed = false,
): LocationRewrite | undefined {
  if (embedded) return undefined;
  if (hostMode(url.hostname) === "single") {
    if (url.pathname !== PINNED_HOME) return undefined;
    // The router uses the existing chooser while the installed URL stays in scope.
    const alias = (from: URL, match: string, path: string) => {
      const next = new URL(from);
      if (next.pathname === match) next.pathname = path;
      return next;
    };
    return {
      input: ({ url }) => alias(url, PINNED_HOME, "/apps"),
      output: ({ url }) => alias(url, "/apps", PINNED_HOME),
    };
  }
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
  matchMedia("(display-mode: fullscreen)").matches ||
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** On a shared host switching apps can reuse the same document. */
export function syncProductHead(path: string) {
  const id = productForHost(ownerOf(path));
  const manifest = document.head.querySelector('link[rel="manifest"]');
  if (
    !id ||
    !manifest ||
    manifest.getAttribute("href") === manifestPath(id, false)
  )
    return;

  const { name, shortName, icons } = installFor(id);
  document.title = name;
  document.head
    .querySelector('meta[name="apple-mobile-web-app-title"]')
    ?.setAttribute("content", shortName);
  for (const link of document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="icon"],link[rel="apple-touch-icon"]',
  )) {
    link.href = `${icons}/${link.href.split("/").at(-1)}`;
  }
  for (const link of document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="apple-touch-startup-image"]',
  )) {
    link.href = `${icons}/startup/${link.href.split("/").at(-1)}`;
  }
  manifest.setAttribute("href", manifestPath(id, false));
}

/** Only a direct Android install owns the on-device updater. Keep the URL
 * on the matching verified product host even if the user switches apps. */
export function nativeUpdateHref(
  id: keyof typeof APP_NAMES,
  { origin }: { origin: string },
  userAgent: string,
) {
  if (id !== "player" && id !== "gameday") return null;
  const client = nativeClient(userAgent);
  if (client?.channel !== "direct" || client.product !== APP_NAMES[id])
    return null;
  const app = new URL(publicUrl(`/apps/${id}`, origin), origin);
  return app.origin === origin && hostRole(app.hostname) === id
    ? new URL("/native/updates", app).href
    : null;
}

/** A shared host keeps explicit sign-in links separate from the account page. */
export function accountHref(
  guild?: string,
  origin = globalThis.location?.origin ?? CANONICAL_ORIGIN,
) {
  const path =
    hostMode(new URL(origin).hostname) === "single"
      ? PINNED_ACCOUNT
      : "/signin";
  return publicUrl(
    guild ? `${path}?guild=${encodeURIComponent(guild)}` : path,
    origin,
  );
}
