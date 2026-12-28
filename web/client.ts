import { type QueryClient, queryOptions } from "@tanstack/react-query";
import type { AppList } from "../src/apps";
import { ACCESS_ERRORS } from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import { MARKER_HEADER } from "../src/core/marker";
import type { EnabledModules, ModuleId } from "../src/core/module-registry";
import { officeAccess } from "../src/core/office";
import type { LogoState } from "../src/core/team-logos";
import type { HOLLOW_CATALOG } from "../src/hollows";
import { cookieDomain, publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import type { Profile, Team } from "../src/profiles";
import type { Workshop } from "../src/workshop";
import { keepApps, keepProfile, keepServers, type Servers } from "./keep";
import { currentMarker, sameSession } from "./offline/marker";
import { read } from "./offline/read";
import { replaceStalePage } from "./offline/register";
import { type ServerClock, workspaceClock } from "./server-clock";
import { showUpdatePage } from "./update-page";

export type Hollow = (typeof HOLLOW_CATALOG)[number];
export type Choice = { id: string; name: string };
export type SharpeningEvents = {
  timeZone?: string;
  operatorId: string;
  events: Rpc<"sharpeningSessions">;
};
export type EventRoster = Rpc<"eventRoster">;
export type GrindCounts = Rpc<"sharpeningCounts">;
export type Server = Choice &
  Partial<StaffGrants> & {
    icon?: string | null;
    member?: true;
  };
type Rpc<Key extends keyof Workshop> = Workshop[Key] extends (
  ...args: never[]
) => infer Result
  ? Awaited<Result>
  : never;
/** `GET /api/dashboard` as every rank with the dashboard reads it: a manager's read has more keys, which no page reading this type may rely on. */
export type Dashboard = Omit<Rpc<"sharpenerDashboard">, "ringHistory"> & {
  schedulingOnly?: true;
  channels: Choice[];
  roles: Choice[];
  csrf: string;
  ringHistory: {
    hollow_id: string;
    ring_uses: number;
    cycles_used: number;
    cycle_capacity: number;
    replaced_at: number;
  }[];
};
/** `GET /api/settings`: what the Settings page and the menu read, with no module work. */
export type SettingsData = Rpc<"settingsRead"> & {
  channels: Choice[];
  forums?: Choice[];
  roles?: Choice[];
  csrf: string;
};
export type OfficeHome = NonNullable<Rpc<"officeHome">>;
type OfficeScope = StaffGrants & EnabledModules & { guild: string };
/** What a manager reads: every section, with the server's roles. */
export type ManagerSettings = Extract<SettingsData, { scope: "manager" }> & {
  roles: Choice[];
};
export type ProfileContext = StaffGrants & {
  now: number;
  serverClock?: ServerClock;
  timeZone?: string;
  /** The modules that are on; Sharpening's sections leave the profile while it is off. */
  enabledModules: ModuleId[];
  /** Whether this person may open Settings. */
  settings: boolean;
  /** Holds Game Day, where a Captain or Alternate with no dashboard tier works. */
  gameday: boolean;
  /** Holds the Player app, whose Profile page is the member's own. */
  player: boolean;
  profile: Profile;
  events?: Rpc<"sharpeningSessions">;
  teams: Team[];
  /** The member's own ranking, present only on their own profile while teams are on. */
  positions?: Rpc<"profilePositions">;
  /** The member's own discipline, present only on their own profile while teams are on. */
  discipline?: Rpc<"profileDiscipline">;
  hollows: Hollow[];
  equipment?: Rpc<"equipmentDescriptor">;
  csrf: string;
  guildId: string;
  server?: Server;
};
export type Directory = Omit<Rpc<"profileDirectory">, "sync"> & {
  timeZone?: string;
  guildId: string;
  csrf: string;
  sync: {
    count: number;
    completedAt: number | null;
    error: string | null;
  } | null;
  hollows: Hollow[];
};
export type ChannelChoice = {
  id: string;
  name: string;
  state: "ok" | "public" | "no-access";
  viewRoleIds: string[];
  forum?: boolean;
};
export type { LeagueLogoState } from "../src/team/league/logos";
export type Teams = {
  teams: Team[];
  /** Managers: this season's record by team. */
  records?: Record<string, string>;
  /** Administrators: whether Hone+ is on, for the teams that have it. */
  honePlus?: Record<string, boolean>;
  /** Managers: every game of each team that has any. */
  games?: Record<string, number>;
  roles: (Choice & { color: string | null; rings: boolean })[];
  guildRoleIds: string[];
  /** Null when Discord could not be read. */
  channels: ChannelChoice[] | null;
  emojis: Choice[];
  /** Whether the Teams module is on: the editor then shows the logo tiles. */
  teamModule: boolean;
  logos: Record<string, LogoState>;
  /** What each team's League tile shows; "ready" has no badge. */
  leagueLogos: Rpc<"teamLogos">["leagueLogos"];
  leagueOptions?: Rpc<"teamLogos">["leagueOptions"];
  /** Reinstall link scoped to this server, for managers; null for others. */
  reinstallUrl: string | null;
  csrf: string;
} & Rpc<"teamLinks">;
export type LabelInventory = Rpc<"labelInventory"> & {
  csrf: string;
  timeZone?: string;
};
export type PeriodReport = Rpc<"sharpeningReport">;
export type LabelDetails = Rpc<"labelDetails"> & {
  csrf: string;
  guildId: string;
};

type ActivityAuth = {
  session: string;
  csrf: string;
  expires: number;
  guildId: string | null;
};
export type ActivityStage = "connecting" | "signing-in";
type ActivityModule = {
  connect(id: string): Promise<void>;
  authorize(
    id: string,
    onStage?: (stage: ActivityStage) => void,
  ): Promise<ActivityAuth>;
  openExternal(url: string): Promise<unknown>;
};

export const embedded = new URLSearchParams(globalThis.location?.search).has(
  "frame_id",
);
/** Drawn inside another page's frame, as in Discord's window. */
export const framed = globalThis.window !== undefined && window.top !== window;
/** Links out of Discord open the public site. Browser links stay in their own deployment. */
export const appHref = (path: string) =>
  publicUrl(
    path,
    embedded
      ? CANONICAL_ORIGIN
      : (globalThis.location?.origin ?? CANONICAL_ORIGIN),
  );

let activity: ActivityModule | undefined;
let activityAuth: ActivityAuth | undefined;
let authorization: Promise<ActivityAuth> | undefined;

// Where the Activity launch is, for the loading card.
let stage: ActivityStage = "connecting";
const stageListeners = new Set<() => void>();
function setStage(next: ActivityStage) {
  stage = next;
  for (const listener of stageListeners) listener();
}
export function subscribeStage(listener: () => void) {
  stageListeners.add(listener);
  return () => void stageListeners.delete(listener);
}
export const activityStage = () => stage;
const NO_ANSWER = "Discord did not answer. Try again.";
const SIGN_IN_TIMEOUT = 15_000;

async function loadActivity() {
  const response = await fetch("/api/config");
  if (!response.ok) throw new ApiError("Discord setup required.", 502);
  const { applicationId } = (await response.json()) as {
    applicationId: string;
  };
  const entry = "/activity.js";
  activity ??= await import(/* @vite-ignore */ entry);
  if (!activity) throw new Error("Discord Activity unavailable.");
  return { host: activity, applicationId };
}

export function hostSession() {
  if (!embedded) return Promise.resolve(undefined);
  if (activityAuth && activityAuth.expires > Date.now() + 30_000)
    return Promise.resolve(activityAuth);
  authorization ??= (async () => {
    setStage("connecting");
    const { host, applicationId } = await loadActivity();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The handshake has its own wait; this one covers sign-in after it.
      activityAuth = await Promise.race([
        host.authorize(applicationId, setStage),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ApiError(NO_ANSWER, 408)),
            SIGN_IN_TIMEOUT + 10_000,
          );
        }),
      ]);
    } catch (error) {
      // A timeout is shown after one wait; Try again sends a new handshake.
      if ((error as { code?: string }).code === "handshake-timeout")
        throw new ApiError((error as Error).message, 408);
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        (error as Error).message || "Discord sign-in failed.",
        401,
      );
    } finally {
      clearTimeout(timer);
    }
    return activityAuth;
  })().finally(() => {
    authorization = undefined;
  });
  return authorization;
}

export async function openOutside(url: string) {
  if (!embedded) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  try {
    const { host, applicationId } = await loadActivity();
    await host.connect(applicationId);
    await host.openExternal(url);
  } catch {
    const notice = document.createElement("div");
    notice.setAttribute("role", "status");
    notice.style.cssText =
      "position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);padding:.5rem 1rem;background:var(--overlay);color:var(--ink);border-radius:.5rem;z-index:9";
    notice.textContent = "Unable to open the link.";
    document.body.appendChild(notice);
    setTimeout(() => notice.remove(), 4000);
  }
}

function retryAfter(header: string | null) {
  if (!header) return undefined;
  const wait = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  return Number.isFinite(wait) ? Math.max(wait, 0) : undefined;
}

/** Said for a save that Sharpen has taken and not finished; the same press asks again. */
export const STILL_SAVING =
  "The change is still saving. Try again in a moment.";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Milliseconds the server asked to wait, from Retry-After. */
    readonly retryAfter?: number,
    /** The form field the server refused, when it named one. */
    readonly field?: string,
    /** The refusal code of an endpoint that names one (Game Day), for a client queue to decide on. */
    readonly code?: string,
    /** What stands in the way of a gate (publish, answer for), and the hash to send back to go ahead. */
    readonly gate?: { hash: string; lines: string[]; ineligible?: boolean },
    /** The answer was not Sharpen's own: a page of the network in between. */
    readonly foreign?: boolean,
  ) {
    super(message);
  }
  /** The one 5xx that is said in words: this page's own sentence, never the answer's. */
  get written() {
    return (
      this.status === 503 &&
      this.code === "still-saving" &&
      !this.foreign &&
      this.message === STILL_SAVING
    );
  }
}

/** The reader may not have this. Any other failure is only a read that did not arrive. */
export const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError && [401, 403].includes(error.status);

type Parameter = string | number | null | undefined;
export function endpoint(
  path: string,
  guild?: string,
  parameters: Record<string, Parameter> = {},
) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin)
    throw new Error("Invalid request origin.");
  if (guild) url.searchParams.set("guild", guild);
  for (const [name, value] of Object.entries(parameters))
    if (value !== undefined && value !== null && value !== "")
      url.searchParams.set(name, String(value));
  return url;
}

/** How long a request may wait for the server before the page shows a failure with Try again. */
const REQUEST_TIMEOUT = 20_000;

async function fetchWithin(url: URL, init: RequestInit) {
  const controller = new AbortController();
  const caller = init.signal;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);
  const stop = () => controller.abort();
  if (caller?.aborted) stop();
  caller?.addEventListener("abort", stop, { once: true });
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut && !caller?.aborted)
      throw new ApiError("The server took too long. Try again.", 408);
    throw error;
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener("abort", stop);
  }
}

export async function request(
  path: string | URL,
  options: RequestInit = {},
  guild?: string,
) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin)
    throw new Error("Invalid request origin.");
  const session = await hostSession();
  const headers = new Headers(options.headers);
  if (guild) headers.set("X-Sharpen-Guild", guild);
  if (session) {
    headers.set("Authorization", `Bearer ${session.session}`);
    if (options.method === "POST") headers.set("X-CSRF-Token", session.csrf);
  } else if (!currentMarker()) headers.set(MARKER_HEADER, "1");
  const init = { cache: "no-store" as const, ...options, headers };
  // Only reads time out: a write that is still committing must not be reported as failed.
  const response = await (!options.method || options.method === "GET"
    ? fetchWithin(url, init)
    : fetch(url, init));
  // An outdated page shows nothing it was sent; the reload brings the current one.
  if (await replaceStalePage(response.headers))
    await new Promise<never>(() => {});
  if (!response.ok) {
    const body = await response
      .json<{
        error?: string;
        field?: string;
        code?: string;
        hash?: string;
        lines?: string[];
        ineligible?: boolean;
      }>()
      .catch(() => null);
    if (body?.code === "update-app") void showUpdatePage();
    // "basic" is the browser's own word that the answer came from this very origin.
    const stillSaving =
      response.status === 503 &&
      response.type === "basic" &&
      body?.code === "still-saving";
    throw new ApiError(
      stillSaving ? STILL_SAVING : body?.error || "Request failed.",
      response.status,
      retryAfter(response.headers.get("Retry-After")),
      body?.field,
      body?.code,
      body?.hash && body.lines
        ? {
            hash: body.hash,
            lines: body.lines,
            ineligible: body.ineligible === true,
          }
        : undefined,
      typeof body?.error !== "string",
    );
  }
  return response;
}

export async function get<T>(
  path: string,
  {
    guild,
    values,
    signal,
  }: {
    guild?: string;
    values?: Record<string, Parameter>;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  return (
    await request(endpoint(path, guild, values), { signal }, guild)
  ).json();
}

/** A page shown from a saved copy has no token. The session it was saved in gets a fresh one. */
async function tokenFor(csrf: string) {
  if (csrf || !sameSession()) return csrf;
  const fresh = await get<{ csrf: string }>("/api/session");
  if (!sameSession()) throw new ApiError(ACCESS_ERRORS.stale, 403);
  return fresh.csrf;
}

export async function post<T>(
  path: string,
  guild: string,
  csrf: string,
  payload: object,
  signal?: AbortSignal,
): Promise<T> {
  const token = await tokenFor(csrf);
  return (
    await request(
      endpoint(path, guild),
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify(payload),
        signal,
      },
      guild,
    )
  ).json();
}

export async function signOut() {
  const { csrf } = await get<{ csrf: string }>("/api/session");
  await post("/api/logout", "", csrf, {});
}

export const serversQuery = (member = false) =>
  read({
    queryKey: ["servers", member],
    keep: keepServers(member),
    queryFn: ({ signal, client, queryKey }) =>
      get<Servers>(member ? "/api/profile-servers" : "/api/servers", {
        signal,
        values: {
          refresh: client.getQueryState(queryKey)?.isInvalidated
            ? "1"
            : undefined,
        },
      }),
  });
export type { AppList };
export const appsQuery = () =>
  read({
    queryKey: ["apps"],
    keep: keepApps,
    queryFn: ({ signal, client, queryKey }) =>
      get<AppList>("/api/apps", {
        signal,
        values: {
          refresh: client.getQueryState(queryKey)?.isInvalidated
            ? "1"
            : undefined,
        },
      }),
  });
export const workspaceKey = (guild: string) => ["workshop", guild] as const;
export const dashboardQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "dashboard"],
    queryFn: ({ signal }) =>
      get<Dashboard>("/api/dashboard", { guild, signal }),
  });
export const settingsQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "settings"],
    queryFn: ({ signal }) =>
      get<SettingsData>("/api/settings", { guild, signal }),
  });
const officeKey = (scope: OfficeScope, page: "office-home" | "sync-history") =>
  [
    ...workspaceKey(scope.guild),
    page,
    scope.administrator,
    scope.manager,
    scope.operator,
    ...scope.enabledModules,
  ] as const;

/** A page that comes a moment after the menu shows what the menu read, and does not ask for it again. */
const JUST_READ = 5_000;
/** Home and Sync history fail independently. A changed viewer must never
 * inherit a previous server's totals while the new read is in flight. */
export const officeHomeQuery = (scope: OfficeScope) =>
  queryOptions({
    queryKey: officeKey(scope, "office-home"),
    queryFn: ({ signal }) =>
      get<OfficeHome>("/api/settings", {
        guild: scope.guild,
        signal,
        values: { home: "1" },
      }),
    enabled: !!scope.guild && officeAccess(scope).home,
    staleTime: JUST_READ,
    gcTime: 0,
  });
export const syncHistoryQuery = (scope: OfficeScope) =>
  queryOptions({
    queryKey: officeKey(scope, "sync-history"),
    queryFn: ({ signal }) =>
      get<Rpc<"syncHistory">>("/api/settings", {
        guild: scope.guild,
        signal,
        values: { sync: "1" },
      }),
    enabled: !!scope.guild && officeAccess(scope).server,
    staleTime: JUST_READ,
    gcTime: 0,
    refetchInterval: 60_000,
  });
/** A change of viewer, grants or modules retires pages and cached reads from the previous access. */
export const profileAccessKey = (viewer: ProfileContext) =>
  [
    viewer.guildId,
    viewer.profile.discord_id,
    viewer.administrator,
    viewer.manager,
    viewer.operator,
    viewer.scheduler,
    viewer.gameday,
    viewer.player,
    ...viewer.enabledModules,
  ].join(":");

/** Access to the viewer's profile gates every page in this server. The app
 * switcher also contains registrations and shortcuts from the old grants. */
export function retireProfileReads(client: QueryClient, guild: string) {
  const cache = client.getQueryCache();
  const pages = cache.findAll({
    queryKey: workspaceKey(guild),
    predicate: ({ queryKey: key }) => key[2] !== "profile" || key[3] !== "self",
  });
  for (const page of pages) {
    // Removing a subscribed query lets the outgoing page recreate it and
    // repeat a now-private read before the new permissions take effect.
    if (page.getObserversCount()) page.reset();
    else cache.remove(page);
  }
  const apps = cache.find({ queryKey: appsQuery().queryKey });
  apps?.reset();
  apps?.invalidate();
  // Denial loads alternatives separately and a grant change keeps the viewer.
  // A list asked before the refusal is dropped, so nobody joins it for the answer after.
  const stale = () =>
    void client.invalidateQueries({
      queryKey: ["servers"],
      refetchType: "none",
    });
  stale();
  void client.cancelQueries({ queryKey: ["servers", true] }).then(stale);
}

export const profileQuery = (guild: string, id?: string) =>
  read({
    queryKey: [...workspaceKey(guild), "profile", id || "self"],
    // Somebody else's profile is work at a desk and stays there.
    keep: id ? "never" : keepProfile(profileAccessKey),
    queryFn: async ({ signal, client, queryKey }) => {
      const sentAtMs = performance.now();
      const viewer = await get<ProfileContext>("/api/profile", {
        guild,
        values: { id },
        signal,
      });
      let previousClock: ServerClock | undefined;
      if (!id) {
        const previous = client.getQueryData<ProfileContext>(queryKey);
        if (
          previous &&
          profileAccessKey(previous) !== profileAccessKey(viewer)
        ) {
          // For somebody else the offline store empties the whole page.
          if (previous.profile.discord_id === viewer.profile.discord_id)
            retireProfileReads(client, guild);
        } else previousClock = previous?.serverClock;
      }
      return {
        ...viewer,
        serverClock: workspaceClock(viewer.now, sentAtMs, previousClock),
      };
    },
  });
/** A manager or administrator's view of a person's phone number; `edit` is false for anyone else. */
export const personPhoneQuery = (guild: string, person: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "person-phone", person],
    queryFn: ({ signal }) =>
      get<{ phone: string | null; edit: boolean; refused?: true }>(
        "/api/person-phone",
        {
          guild,
          values: { person },
          signal,
        },
      ),
  });
export const directoryQuery = (
  guild: string,
  q = "",
  offset = 0,
  registered = false,
  /** Exactly who wears it, instead of a search. */
  number?: string,
) =>
  queryOptions({
    queryKey: [
      ...workspaceKey(guild),
      "people",
      q,
      offset,
      registered,
      number ?? "",
    ],
    queryFn: ({ signal }) =>
      get<Directory>("/api/profiles", {
        guild,
        values: {
          q,
          offset,
          registered: registered ? "1" : undefined,
          number: number || undefined,
        },
        signal,
      }),
  });
export const labelQuery = (guild: string, code: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "label", code],
    queryFn: ({ signal }) =>
      get<LabelDetails>("/api/label-details", {
        guild,
        values: { code },
        signal,
      }),
  });

export function rememberedServer() {
  try {
    return localStorage.getItem("sharpen-server") || undefined;
  } catch {
    return undefined;
  }
}

export function rememberServer(id: string) {
  try {
    localStorage.setItem("sharpen-server", id);
  } catch {}
  // The server reads this one to open the right server from /apps.
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: Safari lacks the Cookie Store API.
    document.cookie = `sharpen_server=${id};${cookieDomain(location.hostname) ? ` Domain=${cookieDomain(location.hostname)};` : ""} Path=/; Max-Age=31536000; Secure; SameSite=Lax`;
  } catch {}
}
