import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { LayoutGrid, Plus, RotateCw, ScanLine, UserRound } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ACCESS_ERRORS,
  MY_PROFILE,
  SCENES,
  SHARPENING_OFF,
  TEAMS_OFF,
} from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import type { AppTeam } from "../src/core/apps";
import { type ModuleId, moduleOn } from "../src/core/module-registry";
import { entryApp } from "../src/core/sweater";
import { deviceScope as phoneScope } from "../src/mobile/model";
import { isSnowflake } from "../src/protocol";
import {
  Beside,
  Stop,
  type StopArt,
  StopWays,
  TryAgain,
  useWait,
} from "./apps/access/stop";
import { clearDevice } from "./apps/device/bridge";
import { DeviceScope } from "./apps/device/context";
import { HomePending } from "./apps/first-frame";
import { OfficeFrame, OfficeRefused } from "./apps/office/frame";
import { signOf } from "./apps/office/places";
import { AppPending } from "./apps/shell";
import { type ActiveRules, RuleHistory } from "./brand/motion";
import {
  ApiError,
  activityStage,
  embedded,
  get,
  hostSession,
  openOutside,
  type ProfileContext,
  profileAccessKey,
  profileQuery,
  rememberedServer,
  rememberServer,
  type Server,
  serversQuery,
  signOut as signOutRequest,
  subscribeStage,
  workspaceKey,
} from "./client";
import { appWindow, signedOutHref, signInHref } from "./hosts";
import { LegacyHostNotice } from "./legacy-host";
import {
  dashboardOpens,
  hasDashboardShell,
  managerLands,
  resolveTeamScope,
  teamPage,
  teamScoped,
} from "./navigation";
import { offlineOf } from "./offline/attached";
import { Onward } from "./onward";
import { ownProfileDoor, ownProfilePath } from "./own-profile";
import { accessLost } from "./query-client";
import { mayPass } from "./refusals";
import type { Search } from "./router";
import { scopedSearch } from "./scoped-search";
import { signFor } from "./shell/meanings";
import { Missing } from "./shell/missing";
import { Scene } from "./shell/scene";
import { PlaceSign } from "./shell/sign";

export { scopedSearch };

import {
  grindPaths,
  HOME_ME,
  inGrind,
  isGrindPath,
  playerPaths,
} from "./routes";
import { labelFailure } from "./scan-result";
import { SessionCover } from "./session-cover";
import { FrameContext } from "./shell/frame";
import { leave } from "./shell/history";
import { rememberFor } from "./shell/memory";
import { Place } from "./shell/place";
import { TourProvider } from "./tour/launch";
import { Button, Empty, Notice, Pending, toast } from "./ui";
import { useCurrentPage } from "./use-current-page";
import { usePageDefaults } from "./use-page-search";

type Scope = StaffGrants & {
  guild: string;
  serverClock?: ProfileContext["serverClock"];
  enabledModules: ModuleId[];
  server?: Server;
  servers?: Server[];
};
const WorkspaceContext = createContext<Scope>({
  guild: "",
  enabledModules: [],
  operator: false,
  manager: false,
  administrator: false,
  scheduler: false,
});
export const useWorkspace = () => useContext(WorkspaceContext);

function scopeOf(
  guild: string,
  viewer: ProfileContext,
  server: Server | undefined = viewer.server,
  servers?: Server[],
): Scope {
  return {
    guild,
    serverClock: viewer.serverClock,
    administrator: viewer.administrator,
    manager: viewer.manager,
    operator: viewer.operator,
    scheduler: viewer.scheduler,
    enabledModules: viewer.enabledModules,
    server,
    servers,
  };
}

/** One server's scope from its viewer's read, for what stands outside the server's pages. What
 * another person or server left in the page's memory goes first. */
export function ViewerScope({
  guild,
  viewer,
  children,
}: {
  guild: string;
  viewer: ProfileContext;
  children: ReactNode;
}) {
  rememberFor(`${guild}:${viewer.profile.discord_id}`);
  return (
    <WorkspaceContext.Provider
      key={profileAccessKey(viewer)}
      value={scopeOf(guild, viewer)}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

/**
 * The search of a link inside the dashboard: what `scopedSearch` carries, plus the team in view when the
 * page linked to uses it. `team` is the scope `useTeamScope()` validated, never the raw parameter; every
 * page builds its in-dashboard links with this.
 */
export function linkSearch(
  search: Search,
  guild: string,
  to: string,
  team: string,
  values: Search = {},
) {
  return scopedSearch(search, guild, {
    ...(team !== "all" && teamScoped(to) ? { team } : {}),
    ...values,
  });
}

export function ExternalLink({
  href,
  onClick,
  onOpen,
  ...props
}: Omit<ComponentProps<"a">, "href" | "target" | "rel"> & {
  href: string;
  children: ReactNode;
  onOpen?: () => void;
}) {
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={
        embedded
          ? (event) => {
              onClick?.(event);
              if (event.defaultPrevented) return;
              event.preventDefault();
              void openOutside(href);
              onOpen?.();
            }
          : onClick
      }
    />
  );
}

/** The one sign-in screen; it returns the person to `next` after Discord. */
export const signInUrl = (next: string) => signInHref(next, location);

export function SignIn() {
  const { pathname, searchStr } = useLocation();
  return embedded ? (
    <Notice>Open Sharpen from a Discord server.</Notice>
  ) : (
    <a
      className="button button--primary"
      href={signInUrl(pathname + searchStr)}
    >
      Sign in
    </a>
  );
}

/** Ends the session from any state, including cards that have no server. */
export function useSignOut() {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  async function signOut() {
    setPending(true);
    try {
      await signOutRequest();
    } catch (failure) {
      // A session that expired in another tab is already signed out.
      if (!(failure instanceof ApiError && failure.status === 401)) {
        toast(
          failure instanceof Error ? failure.message : "Unable to sign out.",
          "error",
        );
        setPending(false);
        return;
      }
    }
    queryClient.clear();
    // Nothing one person read or queued meets the next person's session. The
    // page goes first: the phone app cannot reach its worker and their files.
    await offlineOf(queryClient)?.signedOut();
    await clearDevice({ signedOut: true });
    const installed = appWindow();
    const href = signedOutHref(location, installed);
    leave(href, installed ? "replace" : "assign");
  }
  return { pending, signOut: () => void signOut() };
}

/** A join or installation can happen in a different window while the local and Worker lists are still fresh. */
export function useMembershipRefresh(
  list: "servers" | "apps",
  waiting: boolean,
) {
  const client = useQueryClient();
  const refresh = useCallback(() => {
    if (embedded && list === "apps" && !client.getQueryData(["activity"]))
      void client.invalidateQueries({ queryKey: ["activity"] });
    void client.invalidateQueries(
      { queryKey: [list] },
      { cancelRefetch: false },
    );
  }, [client, list]);
  useEffect(() => {
    if (!waiting || embedded) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [waiting, refresh]);
  return refresh;
}

/** Where Sharpen is added to a server. Nothing is added from inside Discord. */
function installHref(installUrl?: string, guild?: string) {
  const install = !embedded && installUrl ? new URL(installUrl) : undefined;
  if (install && isSnowflake(guild)) {
    install.searchParams.set("guild_id", guild);
    install.searchParams.set("disable_guild_select", "true");
  }
  return install?.href;
}

export function MembershipActions({
  installUrl,
  guild,
  retry,
}: {
  installUrl?: string;
  guild?: string;
  retry: () => void;
}) {
  const install = installHref(installUrl, guild);
  return (
    <>
      {install && (
        <ExternalLink className="button button--primary" href={install}>
          Add Sharpen
        </ExternalLink>
      )}
      <Retry onClick={retry} secondary={!!install} />
    </>
  );
}

function Retry({
  onClick,
  secondary,
}: {
  onClick: () => void;
  secondary?: boolean;
}) {
  return (
    <Button variant={secondary ? "secondary" : "primary"} onClick={onClick}>
      <RotateCw size={16} aria-hidden /> Try again
    </Button>
  );
}

const LAUNCH = [["Connecting", "to Discord…"], ["Signing in…"], ["Loading…"]];

/** Activity launch: the stage it is in, so a stall is never anonymous. */
function Launch({ loading }: { loading: boolean }) {
  const stage = useSyncExternalStore(subscribeStage, activityStage);
  const step = loading ? 2 : stage === "signing-in" ? 1 : 0;
  return (
    <Stop
      live
      title={LAUNCH[step] ?? []}
      art={{ seam: ["discord", "sharpen"], sewn: (step + 1) / 3 }}
    />
  );
}

function SignInRedirect() {
  const { pathname, searchStr, hash } = useLocation();
  useEffect(() => {
    const next = pathname + searchStr;
    if (
      pathname !== playerPaths.hone ||
      searchStr !== "?section=library" ||
      !hash
    ) {
      leave(signInUrl(next), "replace");
      return;
    }
    // Only old library links need the drill catalog before signing in.
    let active = true;
    void import("./apps/hone/bookmark")
      .then(
        ({ drillDestination }) => drillDestination(hash),
        () => next,
      )
      .then((destination) => {
        if (active) leave(signInUrl(destination), "replace");
      });
    return () => {
      active = false;
    };
  }, [pathname, searchStr, hash]);
  // Keep the app frame through navigation. Only Auth paints the sign-in
  // page, including its destination sweater and available providers.
  return <WorkspacePending />;
}

const REQUIRED = ["Access", "required"];
const UNCHECKED = ["Couldn’t check", "your access"];
const APART: StopArt = { seam: ["sharpen", {}] };
const CHOOSE_SERVER = "Choose a Discord server.";
const BROKEN = ["Couldn’t open", "this page"];

/** Opens the same page, or the nearest one, for another server. */
function useServerChoice() {
  const { pathname } = useLocation();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  return (id: string) => {
    rememberServer(id);
    void navigate({
      to: switchedPage(pathname, search),
      search: scopedSearch(search, id),
      replace: true,
    });
  };
}

function ProfileWay({ guild }: { guild?: string }) {
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const server = guild ?? search.guild ?? "";
  return (
    <Link
      className="button button--secondary"
      {...ownProfileDoor(
        undefined,
        server,
        scopedSearch(search, server),
        pathname,
      )}
    >
      <UserRound aria-hidden /> {MY_PROFILE}
    </Link>
  );
}

function Problem({
  error,
  retry,
  home,
  available = [],
}: {
  error: Error;
  retry: () => void;
  home: boolean;
  available?: Server[];
}) {
  const account = useSignOut();
  const choose = useServerChoice();
  const { limited, waiting } = useWait(error);
  const status = error instanceof ApiError ? error.status : 0;
  const unchecked = limited || error.message === ACCESS_ERRORS.membership;
  const torn: StopArt = { seam: ["discord", "sharpen"] };
  const again = <TryAgain onClick={retry} waiting={waiting} />;
  // No answer, a failing server and a refused page have their scenes. A check
  // that could not be made keeps its own words.
  const gone =
    status === 408 && !navigator.onLine
      ? "offline"
      : status === 408 || status >= 500
        ? "down"
        : status === 403 && !unchecked
          ? "denied"
          : undefined;
  if (gone && !unchecked)
    return (
      <Scene
        scene={gone}
        words={SCENES[gone]}
        more={
          <>
            {home && !embedded && <ProfileWay />}
            <StopWays account={account} />
          </>
        }
      >
        <button
          type="button"
          className="er__btn"
          onClick={retry}
          disabled={waiting}
        >
          Try again
        </button>
      </Scene>
    );
  if (embedded) {
    const offline = status === 408;
    return (
      <Stop
        title={
          status === 401
            ? ["Sign-in", "failed"]
            : offline
              ? ["Can’t", "connect"]
              : unchecked
                ? UNCHECKED
                : status === 403
                  ? REQUIRED
                  : BROKEN
        }
        art={
          status === 401 || offline || unchecked
            ? torn
            : status === 403
              ? APART
              : { mark: "loose" }
        }
        message={offline ? undefined : error.message}
        alert
      >
        {again}
      </Stop>
    );
  }
  if (status === 401) return <SignInRedirect />;
  if (unchecked)
    return (
      <Stop
        title={UNCHECKED}
        art={torn}
        message={error.message}
        alert
        account={account}
      >
        {again}
        {home && <ProfileWay />}
      </Stop>
    );
  if (status === 403)
    return (
      <Stop
        title={REQUIRED}
        art={APART}
        message={error.message}
        alert
        account={account}
      >
        {again}
        {home && <ProfileWay />}
      </Stop>
    );
  const choice = error.message === CHOOSE_SERVER && available.length > 0;
  return (
    <Stop
      title={BROKEN}
      art={choice ? { sign: "server" } : { mark: "loose" }}
      message={error.message}
      alert
      servers={choice ? available : undefined}
      onServer={choose}
      account={account}
    >
      <TryAgain onClick={retry} quiet={choice} waiting={waiting} />
    </Stop>
  );
}

/** Do not take a game, printed label or another person's profile to a different server. */
export function switchedPage(pathname: string, search: Search) {
  if (pathname === "/profile" && search.id) return "/people";
  if (/^\/s\//i.test(pathname)) return "/apps/sharpening";
  if (pathname.startsWith("/events/")) return "/sessions";
  if (pathname.startsWith("/apps/gameday/")) return "/apps/gameday";
  if (pathname.startsWith("/apps/player/games/")) return playerPaths.games;
  if (pathname.startsWith("/apps/player/players/")) return playerPaths.home;
  if (pathname.startsWith("/league/")) return "/league";
  if (pathname.startsWith("/teams/")) return "/teams";
  if (pathname.startsWith("/games/")) return "/games";
  return pathname;
}

function NoServers({
  installUrl,
  retry,
  profile,
  wanted,
  available,
  denial,
  server,
}: {
  denial?: Error;
  installUrl?: string;
  retry: () => void;
  profile: boolean;
  wanted?: string;
  available: Server[];
  /** The one they were refused, from their own list. */
  server?: Server;
}) {
  const account = useSignOut();
  const choose = useServerChoice();
  const { waiting } = useWait(denial);
  const install = installHref(installUrl, wanted);
  const others = available.length > 0;
  const add = install && (
    <ExternalLink className="button button--secondary" href={install}>
      <Plus aria-hidden /> Add Sharpen
    </ExternalLink>
  );
  const again = <TryAgain onClick={retry} quiet={others} waiting={waiting} />;
  return (
    <Stop
      title={
        denial
          ? REQUIRED
          : others
            ? ["Server", "unavailable"]
            : ["No Sharpen", "servers"]
      }
      lede={denial && server?.name}
      art={
        denial
          ? { seam: ["sharpen", { server }] }
          : others
            ? { sign: "server" }
            : { mark: "bare" }
      }
      message={
        denial?.message ??
        (others
          ? undefined
          : "Ask your captain or manager for a role in Discord.")
      }
      alert={!!denial}
      servers={available}
      onServer={choose}
      account={account}
    >
      {others ? (
        <Beside>
          {add}
          {again}
        </Beside>
      ) : (
        <>
          {again}
          {(add || profile) && (
            <Beside>
              {add}
              {profile && <ProfileWay guild={wanted} />}
            </Beside>
          )}
        </>
      )}
    </Stop>
  );
}

/** The live profile can deny a server still present in a cached listing. The Worker
 * drops its lists on denial. Read the current alternatives without selecting one. */
function LostMembership({
  guild,
  app,
  known,
  denial,
  retry,
}: {
  guild: string;
  /** In an app's own window, which offers no other page. */
  app: boolean;
  /** From the list read before the refusal. The new one may not have it. */
  known?: Server;
  denial: ApiError;
  retry: () => void;
}) {
  const members = useQuery({ ...serversQuery(true), refetchOnMount: "always" });
  const refresh = useMembershipRefresh("servers", true);
  const [server] = useState(known);
  if (members.error)
    return <Problem error={members.error} retry={refresh} home={false} />;
  if (!members.isFetchedAfterMount || !members.data) return <Pending page />;
  return (
    <NoServers
      denial={denial}
      server={server}
      wanted={guild}
      available={members.data.servers.filter((server) => server.id !== guild)}
      profile={false}
      installUrl={app || mayPass(denial) ? undefined : members.data.installUrl}
      retry={() => {
        refresh();
        retry();
      }}
    />
  );
}

function LabelAccess({
  message,
  status,
  search,
  retry,
}: {
  message: string;
  status?: number;
  search: Search;
  retry: () => void;
}) {
  const account = useSignOut();
  const failure = labelFailure(status, message);
  const failed = status !== 403 && status !== 404;
  if (status === 404)
    return (
      <Scene
        scene="label"
        words={SCENES.label}
        more={
          <>
            <Link to="/apps" search={search}>
              Open my apps
            </Link>
            <StopWays account={account} />
          </>
        }
      >
        <Link className="er__btn" to="/apps/sharpening" search={search}>
          {SCENES.label.action}
        </Link>
      </Scene>
    );
  const [first = "", ...rest] = failure.title.split(" ");
  return (
    <Stop
      title={[first, rest.join(" ")]}
      art={{ sign: status === 403 ? "lock" : failed ? "scan" : "code" }}
      message={failure.text}
      alert
      account={account}
    >
      <Link
        className="button button--primary"
        to="/apps/sharpening"
        search={search}
      >
        <ScanLine aria-hidden /> Open scanner
      </Link>
      {failed ? (
        <TryAgain quiet onClick={retry} />
      ) : (
        <Link className="button button--secondary" to="/apps" search={search}>
          <LayoutGrid aria-hidden /> Open my apps
        </Link>
      )}
    </Stop>
  );
}

export function NotFound() {
  const staff = hasDashboardShell(useWorkspace());
  return <Missing action={<Onward staff={staff} className="er__btn" />} />;
}

export function WorkspaceRedirect({
  guild,
  to = "/profile",
  sticker,
}: {
  guild: string;
  /** Whose skate sticker sent the reader here. */
  sticker?: "mine" | "other";
  to?:
    | "/profile"
    | typeof HOME_ME
    | typeof playerPaths.me
    | "/games"
    | "/settings"
    | "/sessions"
    | typeof playerPaths.home
    | typeof playerPaths.profile
    | typeof playerPaths.schedule
    | typeof playerPaths.sharpening;
}) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const redirected = useRef("");
  useEffect(() => {
    const target = `${guild}:${to}`;
    if (redirected.current === target) return;
    redirected.current = target;
    void navigate({
      to,
      search: { ...scopedSearch(search, guild), sticker },
      replace: true,
    });
  }, [guild, navigate, search, sticker, to]);
  return <Pending page />;
}

/** A dashboard address, for someone who works in Game Day: the game when the address names one, else the Game Day home. */
function GamedayRedirect({
  guild,
  gameId,
}: {
  guild: string;
  gameId?: string;
}) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const isCurrent = useCurrentPage();
  useEffect(() => {
    if (!isCurrent()) return;
    const controller = new AbortController();
    const { signal } = controller;
    const home = () => {
      if (!signal.aborted && isCurrent())
        void navigate({
          to: "/apps/gameday",
          search: scopedSearch(search, guild),
          replace: true,
        });
    };
    if (!gameId) return home();
    // An old link names a game of any team; Game Day opens it only when it is the person's own.
    void get<{ teamId: string }>("/api/gameday/game", {
      guild,
      values: { id: gameId },
      signal,
    }).then(({ teamId }) => {
      if (signal.aborted || !isCurrent()) return;
      void navigate({
        to: "/apps/gameday/$gameId",
        params: { gameId },
        search: scopedSearch(search, guild, {
          team: teamId,
          tab: search.part === "lineup" ? "lineup" : undefined,
        }),
        replace: true,
      });
    }, home);
    return () => controller.abort();
  }, [guild, gameId, navigate, search, isCurrent]);
  return <Pending page />;
}

/** The launcher has no server of its own: it lists every server's apps. */
export function Workspace() {
  const rules = useRef<ActiveRules>({});
  // The committed match, not the pending location: the old page must stay
  // inside its scope until the launcher replaces it.
  const launcher = useRouterState({
    select: (state) =>
      state.matches.some(
        (match) => match.routeId === "/apps" || match.routeId === HOME_ME,
      ),
  });
  return (
    <RuleHistory value={rules}>
      <LegacyHostNotice />
      <PageCover />
      {launcher ? <Outlet /> : <WorkspaceScope />}
    </RuleHistory>
  );
}

function PageCover() {
  const { pathname, searchStr } = useLocation();
  return <SessionCover app={entryApp(pathname + searchStr) ?? "launcher"} />;
}

/** Keep the same frame while access, page code and styles arrive. In
 * Front Office a matched page already has a header around its outlet. */
export function WorkspacePending() {
  const { pathname, searchStr } = useLocation();
  const { guild } = useWorkspace();
  const framed = useContext(FrameContext);
  const app = entryApp(pathname + searchStr);
  if (framed || (guild && app === "dashboard")) return <Pending page />;
  return app ? <AppPending app={app} /> : <HomePending />;
}

export function useActivityGuild() {
  return useQuery({
    queryKey: ["activity"],
    queryFn: () => hostSession().then((result) => result?.guildId ?? null),
    enabled: embedded,
    staleTime: Infinity,
  });
}

/** Home's pages, which have no server scope of their own. */
const isHome = (path: string) => path === "/apps" || path === HOME_ME;

function WorkspaceScope() {
  const { pathname, searchStr } = useLocation();
  const search = useSearch({ strict: false });
  // The URL can already point to /profile while the directory is still
  // mounted. Read the route and its validated id from the same committed match.
  const self =
    useMatch({
      from: "/profile",
      shouldThrow: false,
      select: (match) => !match.search.id,
    }) ?? false;
  // Game Day and the Player app run bare, outside the dashboard.
  const gameday = /^\/apps\/(gameday|player)(\/|$)/.test(pathname);
  const localApp = gameday && appWindow();
  const scanner = inGrind(pathname) || /^\/s\//i.test(pathname) || gameday;
  const directScan = /^\/s\//i.test(pathname);
  // The URL changes before the page does. A frame must suit the page still mounted.
  const held = useRouterState({
    select: (state) => state.matches.at(-1)?.pathname ?? pathname,
  });
  const leaving =
    !isHome(held) &&
    !(held === "/" && embedded) &&
    !isGrindPath(held) &&
    !/^\/(s|apps\/(gameday|player))(\/|$)/i.test(held);
  const host = useActivityGuild();
  const operators = useQuery({
    ...serversQuery(),
    enabled: !embedded && !self,
  });
  const code = directScan ? pathname.split("/")[2] : undefined;
  const label = useQuery({
    queryKey: ["label-owner", code],
    enabled: Boolean(code) && !embedded && operators.isSuccess,
    queryFn: ({ signal }) =>
      get<{ guildId: string }>("/api/label", { values: { code }, signal }),
    retry: false,
  });
  const servers = (operators.data?.servers ?? []).filter(
    (item) => !item.member,
  );
  const wanted = label.data?.guildId || search.guild;
  const needMembers =
    !embedded &&
    (self ||
      (operators.data !== undefined &&
        (!servers.length ||
          Boolean(wanted && !servers.some((item) => item.id === wanted)))));
  const members = useQuery({ ...serversQuery(true), enabled: needMembers });
  const lastServer = offlineOf(useQueryClient())?.held()?.server;
  const available = needMembers ? (members.data?.servers ?? []) : servers;
  const remembered = rememberedServer() ?? lastServer;
  const selected = wanted
    ? available.find((item) => item.id === wanted)
    : (available.find((item) => item.id === remembered) ?? available[0]);
  // The server's own refusal says why it is paused; nothing else is chosen in its place.
  const paused = needMembers
    ? members.data?.paused?.find((id) => !wanted || id === wanted)
    : undefined;
  // A printed label owns its server. Never start a profile read for a guess while resolving it.
  const guild = embedded
    ? host.data || ""
    : directScan && !label.isSuccess
      ? ""
      : selected?.id || paused || "";
  const refreshMembership = useMembershipRefresh(
    "servers",
    !guild && needMembers && members.isSuccess,
  );
  // A staff listing can predate a role change. Verify this viewer before opening a page.
  const own = useQuery({
    ...profileQuery(guild),
    enabled: Boolean(guild),
    // A switch or restored membership changes the key without remounting this
    // observer. Always verify who returned before showing cached pages.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  // An already-open game keeps its offline queue mounted through a network outage.
  // A fresh denial or a different server always goes through access recovery.
  const verified = useRef("");
  usePageDefaults({
    guild:
      !embedded && !directScan && own.isSuccess && guild ? guild : undefined,
  });
  useEffect(() => {
    if (!gameday || !guild) verified.current = "";
    else if (own.isSuccess && !own.isFetching) verified.current = guild;
  }, [gameday, guild, own.isSuccess, own.isFetching]);
  const blocking = (error: Error | null) =>
    error &&
    (!gameday ||
      !guild ||
      guild !== verified.current ||
      (error instanceof ApiError &&
        error.status < 500 &&
        error.status !== 408 &&
        error.status !== 429))
      ? error
      : null;
  const error =
    blocking(host.error) ||
    (!embedded && !self && blocking(operators.error)) ||
    (needMembers && blocking(members.error)) ||
    (guild && blocking(own.error));
  const retry = () => {
    if (host.error) void host.refetch();
    if (operators.error) void operators.refetch();
    if (members.error) void members.refetch();
    if (own.error) void own.refetch();
  };
  const server = own.data?.server?.name ? own.data.server : selected;
  const deviceScope = useRef("");
  const deviceActor = own.data?.profile.discord_id;
  useEffect(() => {
    if (embedded || !gameday) return;
    if (accessLost(error) || (!guild && needMembers && members.isSuccess)) {
      deviceScope.current = "";
      void clearDevice({
        revoked: !(error instanceof ApiError && error.status === 401),
        scope:
          guild && deviceActor ? phoneScope(guild, deviceActor) : undefined,
      });
    } else if (guild) {
      if (deviceScope.current && deviceScope.current !== guild)
        void clearDevice();
      deviceScope.current = guild;
    }
  }, [gameday, guild, error, needMembers, members.isSuccess, deviceActor]);

  useEffect(() => {
    if (self && !embedded && error instanceof ApiError && error.status === 401)
      leave(signInUrl(pathname + searchStr), "replace");
  }, [self, error, pathname, searchStr]);

  if (
    !embedded &&
    guild &&
    error === own.error &&
    error instanceof ApiError &&
    error.status === 403
  )
    return (
      <LostMembership
        guild={guild}
        app={localApp}
        known={selected}
        denial={error}
        retry={retry}
      />
    );
  if (error)
    return (
      <Problem
        error={error instanceof Error ? error : new Error("Request failed.")}
        retry={retry}
        home={!self && !localApp}
        available={available}
      />
    );
  if (
    (embedded && (host.isPending || !host.data)) ||
    (!embedded && !self && operators.isPending) ||
    (needMembers && members.isPending) ||
    (directScan && !embedded && label.isPending) ||
    (guild && (own.isPending || (own.isFetching && !own.isFetchedAfterMount)))
  ) {
    if (embedded && host.isSuccess && !host.data)
      return (
        <Stop title={["Open from", "a server"]} art={{ sign: "server" }}>
          <TryAgain onClick={() => void host.refetch()} />
        </Stop>
      );
    return embedded ? (
      <Launch loading={host.isSuccess} />
    ) : (
      <WorkspacePending />
    );
  }
  if (directScan && !embedded && label.error)
    return (
      <LabelAccess
        message={label.error.message}
        status={
          label.error instanceof ApiError ? label.error.status : undefined
        }
        search={scopedSearch(search, search.guild ?? "")}
        retry={() => void label.refetch()}
      />
    );
  if (!guild)
    return (
      <NoServers
        installUrl={
          localApp
            ? undefined
            : (operators.data?.installUrl ?? members.data?.installUrl)
        }
        retry={refreshMembership}
        profile={!self && !localApp}
        wanted={wanted}
        available={available}
      />
    );
  if (!own.data) return <Pending page />;
  const { manager, operator, scheduler } = own.data;
  const settingsOpen = operator || manager;
  const gamedayOnly = !settingsOpen && !scheduler && own.data.gameday;
  const scope = scopeOf(
    guild,
    own.data,
    server,
    servers.filter((item) => item.operator),
  );
  // What is open beside the page, when it is one of the phone's settings.
  const sideName = search.side?.split("/")[0];
  const key = profileAccessKey(own.data);
  // The screens below start anew with this key, so nothing shows what another person or server left.
  rememberFor(`${guild}:${own.data.profile.discord_id}`);
  // My own profile has a page: in Stride for anyone who holds the app, else in Home.
  if (self)
    return (
      <WorkspaceRedirect guild={guild} to={ownProfilePath(own.data.player)} />
    );
  // A scanned code while Sharpening is off says so, in the person's terms.
  if (
    directScan &&
    !embedded &&
    !operator &&
    own.data &&
    !moduleOn(own.data, "sharpening")
  )
    return (
      <WorkspaceContext.Provider key={key} value={scope}>
        <OfficeFrame servers={available} viewer={own.data}>
          <Empty
            action={
              <>
                <Link
                  className="button"
                  {...ownProfileDoor(
                    own.data?.player,
                    guild,
                    scopedSearch(search, guild),
                    pathname,
                  )}
                >
                  {MY_PROFILE}
                </Link>
                {settingsOpen && (
                  <Link
                    className="button"
                    to="/settings"
                    search={scopedSearch(search, guild)}
                  >
                    Open settings
                  </Link>
                )}
              </>
            }
          >
            {SHARPENING_OFF}
          </Empty>
        </OfficeFrame>
      </WorkspaceContext.Provider>
    );
  // A Captain or Alternate with no dashboard standing works in Game Day: a dashboard link opens the same game there.
  if (
    gamedayOnly &&
    !self &&
    (!scanner || leaving) &&
    !isHome(pathname) &&
    !(pathname === "/" && embedded)
  )
    return (
      <GamedayRedirect
        guild={guild}
        gameId={/^\/games\/([^/]+)$/.exec(held)?.[1]}
      />
    );
  const managerHome = managerLands({
    pathname,
    operator,
    manager,
    embedded,
  });
  // A sticker on a skate opens the scanner for a sharpener; anybody else reads why on My skates.
  if (directScan && !embedded && !operator && own.data.player)
    return (
      <WorkspaceRedirect
        guild={guild}
        to={playerPaths.sharpening}
        sticker={
          own.data.profile.codes.some(
            (item) => item.code === code?.toUpperCase(),
          )
            ? "mine"
            : "other"
        }
      />
    );
  // Scheduling alone grants only the limited Front Office form, even via a Grind link.
  if (
    !operator &&
    scheduler &&
    (pathname === grindPaths.sessions ||
      pathname === grindPaths.schedule ||
      pathname === grindPaths.import)
  )
    return <WorkspaceRedirect guild={guild} to="/sessions" />;
  // Scheduling is a complete destination even without private session or management access.
  if (
    !operator &&
    scheduler &&
    !embedded &&
    (pathname === "/dashboard" || pathname === "/") &&
    !manager
  )
    return <WorkspaceRedirect guild={guild} to="/sessions" />;
  // Its own address says so in place. Every other page of it leads home.
  const refused =
    !embedded && pathname === "/dashboard" && !dashboardOpens(pathname, scope);
  const disabledTeam =
    manager && !moduleOn(scope, "team") && teamPage(pathname);
  if (
    !self &&
    !gameday &&
    !isHome(pathname) &&
    !managerHome &&
    !disabledTeam &&
    !refused &&
    ((embedded && pathname === "/") || !dashboardOpens(pathname, scope))
  )
    return <WorkspaceRedirect guild={guild} />;
  if (scanner)
    return (
      <WorkspaceContext.Provider key={key} value={scope}>
        <Tours
          viewer={JSON.stringify([
            own.data.profile.discord_id,
            own.data.profile.person?.id,
          ])}
          surface={
            pathname.startsWith("/apps/player")
              ? "player"
              : pathname.startsWith("/apps/gameday")
                ? "gameday"
                : "sharpening"
          }
        >
          <DeviceScope
            actor={own.data.profile.discord_id}
            app={
              embedded || !gameday
                ? undefined
                : pathname.startsWith("/apps/player")
                  ? "player"
                  : "gameday"
            }
            guild={guild}
            link={
              search.kit === "bag" ||
              search.kit === "rink" ||
              (pathname === playerPaths.schedule &&
                (/^trips(\.|$)/.test(search.preference ?? "") ||
                  (moduleOn(scope, "stick-puck") &&
                    (search.preference === "ice" ||
                      search.preference === "ice.times"))))
            }
            preferences={
              !embedded &&
              (sideName === "settings" ||
                sideName === "trips" ||
                sideName === "account" ||
                pathname === playerPaths.schedule ||
                pathname === "/apps/gameday/team/settings")
            }
          >
            <Outlet />
          </DeviceScope>
        </Tours>
      </WorkspaceContext.Provider>
    );
  return (
    <WorkspaceContext.Provider key={key} value={scope}>
      <Tours viewer={own.data.profile.discord_id}>
        <OfficeFrame servers={available} viewer={own.data}>
          {refused ? (
            <OfficeRefused />
          ) : disabledTeam ? (
            <Place
              id="office-team-off"
              title={disabledTeam.label}
              paint="snow"
              low
              sign={
                <PlaceSign
                  sign={signOf(disabledTeam) ?? signFor("teams")}
                  name=""
                />
              }
              wide
            >
              <Empty
                action={
                  <Link
                    className="button"
                    to="/settings"
                    search={scopedSearch(search, guild)}
                  >
                    Open settings
                  </Link>
                }
              >
                {TEAMS_OFF}
              </Empty>
            </Place>
          ) : (
            <Outlet />
          )}
        </OfficeFrame>
      </Tours>
    </WorkspaceContext.Provider>
  );
}

/** A running tour stays mounted across the pages it visits. */
function Tours({
  children,
  viewer,
  surface,
}: {
  children: ReactNode;
  viewer: string;
  surface?: "player" | "gameday" | "sharpening";
}) {
  const scope = useWorkspace();
  const { guild, administrator, operator, scheduler, manager } = scope;
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  if (!surface && !operator && !manager && !scheduler) return <>{children}</>;
  const reach = (path: string) => {
    if (surface === "gameday") return path.startsWith("/apps/gameday");
    if (surface === "player") return path.startsWith("/apps/player");
    if (surface === "sharpening") return operator && isGrindPath(path);
    return dashboardOpens(path, scope);
  };
  return (
    <TourProvider
      key={JSON.stringify([surface, guild, viewer])}
      guild={guild}
      viewer={viewer}
      surface={surface}
      enabledModules={scope.enabledModules}
      administrator={administrator}
      operator={operator}
      manager={manager}
      scheduler={scheduler}
      reach={reach}
      open={(to, values) =>
        navigate({
          to,
          search: scopedSearch(search, guild, {
            ...(surface === "gameday" && { team: search.team }),
            ...values,
          }),
        })
      }
    >
      {children}
    </TourProvider>
  );
}

/** One read of the team module's overview; the menu and the League route share its query. */
const readTeamOverview = (guild: string, signal?: AbortSignal) =>
  get<{
    manager: boolean;
    players: boolean;
    games: boolean;
    league: boolean;
    teams: (AppTeam & { rank: string | null })[];
    likelySuspensions: number | null;
  }>("/api/team/overview", { guild, signal });

export const teamOverviewQuery = (guild: string) => ({
  queryKey: [...workspaceKey(guild), "team-overview"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    readTeamOverview(guild, signal),
  retry: false as const,
});

/** The team module's overview: what the menu offers and the counts managers act on. */
export function useTeamOverview(
  guild: string,
  enabled = true,
  read?: { staleTime: number; refetchInterval: false },
) {
  const scope = useWorkspace();
  return useQuery({
    ...teamOverviewQuery(guild),
    ...read,
    enabled: enabled && scope.manager && moduleOn(scope, "team"),
  });
}

/**
 * The team a manager or administrator is looking at. Returns `{ ready, team }`: `team` is 'all' or the id
 * of a team of this server (an unknown id reads as 'all'), never the raw `team` parameter; `ready` is
 * false until the team list has loaded, and true at once for anyone with no team control. A page adopts
 * the scope by listing itself in `teamScoped` (navigation.ts), gating its query with `enabled: ready`,
 * and building every in-dashboard link with `linkSearch`.
 */
export function useTeamScope(): { ready: boolean; team: "all" | string } {
  const { guild } = useWorkspace();
  const { team } = useSearch({ strict: false });
  const overview = useTeamOverview(guild);
  return {
    // A query that is not running (no dashboard shell) is not one to wait for.
    ready: !(overview.isPending && overview.fetchStatus !== "idle"),
    team: resolveTeamScope(team, overview.data?.teams),
  };
}
