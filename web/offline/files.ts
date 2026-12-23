// The worker's decisions, with no browser state: which request it may answer and with what.
import type { PageHashes } from "../../src/core/content-policy.ts";
import { guideId } from "../../src/core/rink-guides.ts";
import {
  formerGuidesHost,
  hostMode,
  hostRole,
  internalPath,
  ownerOf,
} from "../../src/hosts.ts";

export const OFFLINE_APPS = [
  "player",
  "gameday",
  "sharpening",
  "admin",
  "rinks",
  "docs",
] as const;
export type OfflineApp = (typeof OFFLINE_APPS)[number];

export type WorkerConfig = {
  app: OfflineApp;
  version: string;
  /** Every file an offline page of the app needs, apart from the page itself. */
  files: string[];
  /** Fetched after installing; a failure does not matter. */
  media: string[];
  mediaVersion: string;
  /** The files of each special theme. The worn one is kept, and the next. */
  themes?: Record<string, string[]>;
  /** The SHA-256 of each file and picture, by path. */
  hashes: Record<string, string>;
  /** The Content-Type of each, by path. */
  types: Record<string, string>;
  /** What the app's own page always names. */
  mark: string;
  /** The guides' inline code, by page; only the docs have it. */
  pages?: Record<string, PageHashes>;
};

export const CACHE_PREFIX = "sharpen-offline:";
export const PAGE_LIMIT = 40;
export const IMAGE_LIMIT = 120;
export const AGE_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;
const CLOCK_SLACK_MS = 5 * 60 * 1000;

export const workerPath = (app: OfflineApp) => `/sw-${app}.js`;
export const scopeOf = (_app: OfflineApp) => "/";
export const shellOf = (_app: OfflineApp) => "/";

/** The app whose worker a host serves; none in single-host mode, which includes Discord's frame. */
export function hostApp(hostname: string): OfflineApp | null {
  if (hostMode(hostname) === "single" || formerGuidesHost(hostname))
    return null;
  const role = hostRole(hostname);
  return OFFLINE_APPS.find((app) => app === role) ?? null;
}

/** The worker an address registered before its pages moved, which is now removed. */
export function movedApp(hostname: string): OfflineApp | null {
  if (formerGuidesHost(hostname)) return "docs";
  return hostMode(hostname) !== "single" && hostRole(hostname) === "apex"
    ? "rinks"
    : null;
}

/** The worker the page at `url` registers. */
export function pageApp(url: URL): OfflineApp | null {
  const app = hostApp(url.hostname);
  return url.searchParams.has("frame_id") ? null : app;
}

export type RequestFacts = {
  url: string;
  method: string;
  mode: string;
  destination: string;
  range: boolean;
};

export type Decision =
  | { kind: "network" }
  | { kind: "page"; key: string }
  | { kind: "asset"; path: string }
  | { kind: "file" }
  | { kind: "media" }
  | { kind: "image" };

const NETWORK: Decision = { kind: "network" };
const NEVER = /^\/(?:api|auth|go|signin|s|replay)(?:\/|$)/i;
const FRAMES = new Set(["iframe", "frame", "embed", "object"]);

/** Anything unusual goes past the worker untouched, so an encoded or doubled path never needs interpreting. */
export function decide(
  request: RequestFacts,
  config: WorkerConfig,
  origin: string,
): Decision {
  const url = new URL(request.url);
  const path = url.pathname;
  if (
    request.method !== "GET" ||
    request.range ||
    url.origin !== origin ||
    url.searchParams.has("frame_id") ||
    /%|\\|\/\//.test(path) ||
    NEVER.test(path)
  )
    return NETWORK;
  if (request.mode === "navigate") {
    if (FRAMES.has(request.destination) || /\.[^/]*$/.test(path))
      return NETWORK;
    return pageKey(url, config.app);
  }
  if (url.search) return NETWORK;
  if (/^\/assets\/[\w.-]+$/.test(path)) return { kind: "asset", path };
  if (config.files.includes(path)) return { kind: "file" };
  if (config.media.includes(path)) return { kind: "media" };
  if (config.app === "docs" && /^\/docs\/img\/[\w./-]+$/.test(path))
    return { kind: "image" };
  return NETWORK;
}

function pageKey(url: URL, app: OfflineApp): Decision {
  const path = url.pathname;
  if (app === "rinks")
    return path === "/" || guideId(path.slice(1))
      ? { kind: "page", key: path }
      : NETWORK;
  if (ownerOf(`${internalPath(url)}${url.search}`) !== app) return NETWORK;
  // An app is one page whatever its address; the docs are one page each.
  return { kind: "page", key: app === "docs" ? path : shellOf(app) };
}

export type ResponseFacts = {
  status: number;
  redirected: boolean;
  type: string;
  headers: { get(name: string): string | null; has(name: string): boolean };
};

/** A page is only ever HTML, and nothing else is ever stored as HTML. */
export function storable(response: ResponseFacts, as: "page" | "file") {
  const html = /^text\/html\b/i.test(
    response.headers.get("Content-Type") ?? "",
  );
  return (
    response.status === 200 &&
    !response.redirected &&
    (response.type === "basic" || response.type === "default") &&
    !response.headers.has("Set-Cookie") &&
    html === (as === "page")
  );
}

/**
 * Whether a page is the app's own and can start from what is saved: every built file an app's page
 * names is on the list. A guide reads without its files.
 */
export function complete(
  html: string,
  {
    app,
    files,
    mark,
    themes,
  }: Pick<WorkerConfig, "app" | "files" | "mark" | "themes">,
) {
  return (
    html.includes(mark) &&
    (app === "docs" ||
      (html.match(/\/assets\/[^"'\s()<>?#\\]+/g) ?? []).every((path) =>
        [files, ...Object.values(themes ?? {})].some((list) =>
          list.includes(path),
        ),
      ))
  );
}

/** Also true without a date that can be read, or with one further ahead than clocks differ. */
export const tooOld = (date: string | null, now: number) => {
  const age = now - Date.parse(date ?? "");
  return !(age >= -CLOCK_SLACK_MS && age <= AGE_LIMIT_MS);
};

/** The entries to drop, given oldest first. */
export function surplus(
  entries: { url: string; date: string | null }[],
  limit: number,
  now: number,
) {
  const kept = entries.filter((entry) => !tooOld(entry.date, now));
  const over = new Set(kept.slice(0, Math.max(0, kept.length - limit)));
  return entries
    .filter((entry) => tooOld(entry.date, now) || over.has(entry))
    .map((entry) => entry.url);
}

/**
 * The caches of the same kind that were made before `own`, from names given oldest first. A worker
 * knows of no other that it is older than its own, so it deletes none.
 */
export function madeBefore(names: string[], own: string) {
  const kind = own.slice(0, own.lastIndexOf(":") + 1);
  return names
    .slice(0, Math.max(0, names.indexOf(own)))
    .filter((name) => name.startsWith(kind));
}

/**
 * Earlier versions to delete, given oldest first. The last two that were installed stay while a page
 * is open; no page runs on one whose install never finished.
 */
export function retiredCaches(
  names: string[],
  app: OfflineApp,
  current: string,
  openWindows: number,
  unfinished: ReadonlySet<string> = new Set(),
) {
  const earlier = madeBefore(names, `${CACHE_PREFIX}${app}:v:${current}`);
  const whole = earlier.filter((name) => !unfinished.has(name));
  return [
    ...earlier.filter((name) => unfinished.has(name)),
    ...(openWindows ? whole.slice(0, -2) : whole),
  ];
}
