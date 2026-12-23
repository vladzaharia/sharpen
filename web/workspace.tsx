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
import { LogOut, RotateCw } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { MY_PROFILE, SHARPENING_OFF, TEAMS_OFF } from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import type { AppTeam } from "../src/core/apps";
import { type ModuleId, moduleOn } from "../src/core/module-registry";
import { entryApp } from "../src/core/sweater";
import { deviceScope as phoneScope } from "../src/mobile/model";
import { isSnowflake } from "../src/protocol";
import { AccessCard } from "./access-card";
import { clearDevice } from "./apps/device/bridge";
import { DeviceScope } from "./apps/device/context";
import { AppHeader, AppPending, StaffServer } from "./apps/shell";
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
  isCurrent,
  managerLands,
  resolveTeamScope,
  teamPage,
  teamScoped,
} from "./navigation";
import { OfficeHeader } from "./office-navigation";
import { offlineOf } from "./offline/attached";
import { ownProfileDoor } from "./own-profile";
import { accessLost } from "./query-client";
import { mayPass } from "./refusals";
import type { Search } from "./router";
import { grindPaths, isGrindPath, playerPaths } from "./routes";
import { labelFailure } from "./scan-result";
import { SessionCover } from "./session-cover";
import { AccountPageDoor, PhoneDoor, ProfileDoor } from "./shell/account/doors";
import { Doors } from "./shell/account/parts";
import { StaffAccount } from "./shell/account/staff";
import { FrameContext } from "./shell/frame";
import { leave } from "./shell/history";
import { rememberFor } from "./shell/memory";
import { TourProvider } from "./tour/launch";
import {
  Button,
  Empty,
  Failure,
  IconButton,
  Notice,
  PageHeading,
  Pending,
  SelectField,
  toast,
} from "./ui";
import { useCurrentPage } from "./use-current-page";
import { usePageDefaults } from "./use-page-search";

const MemberProfile = lazy(async () => ({
  default: (await import("./people")).PlayerProfile,
}));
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

export function scopedSearch(
  search: Search,
  guild: string,
  values: Search = {},
) {
  const context = Object.fromEntries(
    embedded
      ? Object.entries(search).filter(([key]) =>
          [
            "frame_id",
            "instance_id",
            "guild_id",
            "channel_id",
            "platform",
            "location_id",
            "custom_id",
            "mobile_orientation",
            "parent_origin",
          ].includes(key),
        )
      : [],
  );
  return { ...context, guild: guild || undefined, ...values };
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

export function MembershipActions({
  installUrl,
  guild,
  retry,
}: {
  installUrl?: string;
  guild?: string;
  retry: () => void;
}) {
  const install = !embedded && installUrl ? new URL(installUrl) : undefined;
  if (install && isSnowflake(guild)) {
    install.searchParams.set("guild_id", guild);
    install.searchParams.set("disable_guild_select", "true");
  }
  return (
    <>
      {install && (
        <ExternalLink className="button button--primary" href={install.href}>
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

const LAUNCH = ["Connecting to Discord…", "Signing in…", "Loading…"];

/** Activity launch: the stage it is in, so a stall is never anonymous. */
function Launch({ loading }: { loading: boolean }) {
  const stage = useSyncExternalStore(subscribeStage, activityStage);
  const step = loading ? 2 : stage === "signing-in" ? 1 : 0;
  return (
    <div className="launch" role="status">
      <span className="launch-steps" aria-hidden>
        {LAUNCH.map((label, index) => (
          <span
            key={label}
            data-state={
              index < step ? "done" : index === step ? "active" : undefined
            }
          />
        ))}
      </span>
      <p className="pending">
        <RotateCw size={16} aria-hidden /> {LAUNCH[step]}
      </p>
    </div>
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

function Problem({
  error,
  retry,
  home,
}: {
  error: Error;
  retry: () => void;
  home: boolean;
}) {
  const { pending, signOut } = useSignOut();
  const status = error instanceof ApiError ? error.status : 0;
  const search = useSearch({ strict: false });
  if (embedded) {
    const title =
      status === 401
        ? "Sign-in failed"
        : status === 408
          ? "Can't connect"
          : status === 403
            ? "Access required"
            : "Couldn’t open this page";
    return (
      <AccessCard title={title}>
        <Failure error={error} action={<Retry onClick={retry} />} />
      </AccessCard>
    );
  }
  if (status === 401) return <SignInRedirect />;
  const forbidden = status === 403;
  return (
    <AccessCard
      title={forbidden ? "Access required" : "Couldn’t open this page"}
      onSignOut={signOut}
      signingOut={pending}
    >
      <Failure
        error={error}
        action={
          forbidden && home ? (
            <Link
              className="button button--primary"
              to="/profile"
              search={scopedSearch(search, search.guild ?? "")}
            >
              {MY_PROFILE}
            </Link>
          ) : (
            <Retry onClick={retry} />
          )
        }
      />
    </AccessCard>
  );
}

/** Do not take a game, printed label or another person's profile to a different server. */
function switchedPage(pathname: string, search: Search) {
  if (pathname === "/profile" && search.id) return "/profiles";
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
}: {
  denial?: Error;
  installUrl?: string;
  retry: () => void;
  profile: boolean;
  wanted?: string;
  available: Server[];
}) {
  const { pending, signOut } = useSignOut();
  const { pathname } = useLocation();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  return (
    <AccessCard
      title={
        denial
          ? "Access required"
          : available.length
            ? "Server unavailable"
            : "No Sharpen servers"
      }
      onSignOut={signOut}
      signingOut={pending}
    >
      {denial && <Notice tone="error">{denial.message}</Notice>}
      {!!available.length && (
        <SelectField
          label="Server"
          hideLabel
          required
          empty="Choose a server"
          value=""
          options={available.map((server) => ({
            value: server.id,
            label: server.name,
          }))}
          onValueChange={(id) => {
            if (!id) return;
            rememberServer(id);
            void navigate({
              to: switchedPage(pathname, search),
              search: scopedSearch(search, id),
              replace: true,
            });
          }}
        />
      )}
      <MembershipActions installUrl={installUrl} guild={wanted} retry={retry} />
      {profile && !available.length && (
        <Link
          className="button button--secondary"
          to="/profile"
          search={scopedSearch(search, wanted ?? "")}
        >
          {MY_PROFILE}
        </Link>
      )}
    </AccessCard>
  );
}

/** The live profile can deny a server still present in a cached listing. The Worker
 * drops its lists on denial. Read the current alternatives without selecting one. */
function LostMembership({
  guild,
  denial,
  retry,
}: {
  guild: string;
  denial: ApiError;
  retry: () => void;
}) {
  const members = useQuery({ ...serversQuery(true), refetchOnMount: "always" });
  const refresh = useMembershipRefresh("servers", true);
  if (members.error)
    return <Problem error={members.error} retry={refresh} home={false} />;
  if (!members.isFetchedAfterMount || !members.data) return <Pending page />;
  return (
    <NoServers
      denial={denial}
      wanted={guild}
      available={members.data.servers.filter((server) => server.id !== guild)}
      profile={false}
      installUrl={mayPass(denial) ? undefined : members.data.installUrl}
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
}: {
  message: string;
  status?: number;
  search: Search;
}) {
  const { pending, signOut } = useSignOut();
  const failure = labelFailure(status, message);
  return (
    <AccessCard title={failure.title} onSignOut={signOut} signingOut={pending}>
      {failure.text && <Notice tone="error">{failure.text}</Notice>}
      <Link
        className="button button--primary"
        to="/apps/sharpening"
        search={search}
      >
        Open scanner
      </Link>
    </AccessCard>
  );
}

export function NotFound() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false }) as Search;
  return (
    <>
      <PageHeading title="Page not found" />
      <Empty
        action={
          <Link
            className="button button--primary"
            to="/dashboard"
            search={scopedSearch(search, guild)}
          >
            Overview
          </Link>
        }
      >
        This page does not exist.
      </Empty>
    </>
  );
}

export function WorkspaceRedirect({
  guild,
  to = "/profile",
  side,
}: {
  guild: string;
  side?: "profile";
  to?:
    | "/profile"
    | "/games"
    | "/settings"
    | "/sessions"
    | typeof playerPaths.home
    | typeof playerPaths.profile
    | typeof playerPaths.schedule;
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
      search: scopedSearch(search, guild, side && { side }),
      replace: true,
    });
  }, [guild, navigate, search, side, to]);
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
    select: (state) => state.matches.some((match) => match.routeId === "/apps"),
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
  return framed || !app || (guild && app === "dashboard") ? (
    <Pending page />
  ) : (
    <AppPending app={app} />
  );
}

export function useActivityGuild() {
  return useQuery({
    queryKey: ["activity"],
    queryFn: () => hostSession().then((result) => result?.guildId ?? null),
    enabled: embedded,
    staleTime: Infinity,
  });
}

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
  const scanner = isGrindPath(pathname) || /^\/s\//i.test(pathname) || gameday;
  const directScan = /^\/s\//i.test(pathname);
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
    return <LostMembership guild={guild} denial={error} retry={retry} />;
  if (error)
    return (
      <Problem
        error={error instanceof Error ? error : new Error("Request failed.")}
        retry={retry}
        home={!self && !localApp}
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
        <AccessCard title="Open from a server">
          <Retry onClick={() => void host.refetch()} />
        </AccessCard>
      );
    return embedded ? (
      <AccessCard title="Sharpen">
        <Launch loading={host.isSuccess} />
      </AccessCard>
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
  const { administrator, manager, operator, scheduler, enabledModules } =
    own.data;
  const settingsOpen = operator || manager;
  const gamedayOnly = !settingsOpen && !scheduler && own.data.gameday;
  const scope: Scope = {
    guild,
    serverClock: own.data.serverClock,
    administrator,
    manager,
    operator,
    scheduler,
    enabledModules,
    server,
    servers: servers.filter((item) => item.operator),
  };
  // What is open beside the page, when it is one of the phone's settings.
  const sideName = search.side?.split("/")[0];
  const key = profileAccessKey(own.data);
  // The screens below start anew with this key, so nothing shows what another person or server left.
  rememberFor(`${guild}:${own.data.profile.discord_id}`);
  // My own profile opens beside Stride's first page, for anyone who holds the app.
  if (self && own.data?.player)
    return (
      <WorkspaceRedirect guild={guild} to={playerPaths.home} side="profile" />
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
        <DashboardShell servers={available} viewer={own.data}>
          <Empty
            action={
              <>
                <Link
                  className="button"
                  {...ownProfileDoor(
                    own.data?.player,
                    scopedSearch(search, guild),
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
        </DashboardShell>
      </WorkspaceContext.Provider>
    );
  // A Captain or Alternate with no dashboard standing works in Game Day: a dashboard link opens the same game there.
  if (
    gamedayOnly &&
    !self &&
    !scanner &&
    pathname !== "/apps" &&
    !(pathname === "/" && embedded)
  )
    return (
      <GamedayRedirect
        guild={guild}
        gameId={/^\/games\/([^/]+)$/.exec(pathname)?.[1]}
      />
    );
  const managerHome = managerLands({
    pathname,
    operator,
    manager,
    embedded,
  });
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
  const disabledTeam =
    manager && !moduleOn(scope, "team") && teamPage(pathname);
  if (
    !self &&
    !gameday &&
    pathname !== "/apps" &&
    !managerHome &&
    !disabledTeam &&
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
              /^settings\/trips\/trips(\/|$)/.test(search.side ?? "") ||
              (pathname === playerPaths.schedule &&
                (/^trips(\.|$)/.test(search.preference ?? "") ||
                  (moduleOn(scope, "stick-puck") &&
                    (search.preference === "ice" ||
                      search.preference === "ice.times"))))
            }
            preferences={
              !embedded &&
              (sideName === "settings" ||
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
        <DashboardShell servers={available} viewer={own.data}>
          {disabledTeam ? (
            <>
              <PageHeading title={disabledTeam.label} />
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
            </>
          ) : self ? (
            <Suspense fallback={<Pending page />}>
              <MemberProfile selfOnly />
            </Suspense>
          ) : (
            <Outlet />
          )}
        </DashboardShell>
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
export function useTeamOverview(guild: string, enabled = true) {
  const scope = useWorkspace();
  return useQuery({
    ...teamOverviewQuery(guild),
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

function DashboardShell({
  servers,
  children,
  viewer,
}: {
  servers: Server[];
  children: ReactNode;
  viewer: ProfileContext;
}) {
  const scope = useWorkspace();
  const shell = hasDashboardShell(scope);
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { pending: signingOut, signOut } = useSignOut();
  const selectServer = (id: string) => {
    rememberServer(id);
    void navigate({
      to: switchedPage(pathname, search),
      replace: true,
      search: scopedSearch(search, id),
    });
  };
  const fullWidth =
    shell &&
    (isCurrent("/dashboard", pathname) ||
      (pathname.startsWith("/games/") && moduleOn(scope, "team")) ||
      (pathname.startsWith("/events/") && moduleOn(scope, "sharpening")));
  return (
    <div className={shell ? "office" : "office office-member"}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {shell ? (
        <OfficeHeader
          servers={servers}
          onSelect={selectServer}
          viewer={viewer}
        />
      ) : (
        <AppHeader
          app="player"
          themeTeams={[]}
          context={<StaffServer servers={servers} />}
          identity={
            <StaffAccount servers={servers} onSelect={selectServer}>
              {() => (
                <Doors>
                  {embedded && <ProfileDoor />}
                  <AccountPageDoor />
                  <PhoneDoor />
                </Doors>
              )}
            </StaffAccount>
          }
        >
          {!embedded && (
            <IconButton
              label="Sign out"
              variant="quiet"
              disabled={signingOut}
              onClick={signOut}
            >
              <LogOut size={18} aria-hidden />
            </IconButton>
          )}
        </AppHeader>
      )}
      <main
        id="main"
        className={fullWidth ? undefined : "app-content"}
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  );
}
