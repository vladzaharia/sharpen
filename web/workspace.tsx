import { Dialog } from "@base-ui/react/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  CircleUser,
  Ellipsis,
  LayoutGrid,
  LogOut,
  Menu,
  RotateCw,
  ScanLine,
  X,
} from "lucide-react";
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { MY_APPS, MY_PROFILE, SHARPENING_OFF, TEAMS_OFF } from "../src/copy";
import type { StaffGrants } from "../src/core/access";
import { type ModuleId, moduleOn } from "../src/core/module-registry";
import { isSnowflake } from "../src/protocol";
import { clearQueues } from "./apps/queue";
import { AppHeader } from "./apps/shell";
import { Crest } from "./brand";
import {
  ApiError,
  activityStage,
  appHref,
  appsQuery,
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
import { signedOutHref, signInHref } from "./hosts";
import { LegacyHostNotice } from "./legacy-host";
import {
  dashboardOpens,
  games,
  hasDashboardShell,
  isCurrent,
  managerLands,
  type NavGroup,
  type NavItem,
  operatorGroups,
  people,
  phoneTabs,
  players,
  resolveTeamScope,
  scan,
  settings,
  teamPage,
  teamScoped,
} from "./navigation";
import { ownProfilePath } from "./own-profile";
import type { Search } from "./router";
import { playerPaths } from "./routes";
import { labelFailure } from "./scan-result";
import { TourProvider } from "./tour/launch";
import {
  AccessCard,
  Avatar,
  Brand,
  Button,
  Empty,
  Failure,
  IconButton,
  Notice,
  PageHeading,
  Pending,
  SelectField,
  Sheet,
  toast,
} from "./ui";

const MemberProfile = lazy(async () => ({
  default: (await import("./people")).PlayerProfile,
}));
type Scope = StaffGrants & {
  guild: string;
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
  children,
  className,
  onOpen,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  onOpen?: () => void;
}) {
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={
        embedded
          ? (event) => {
              event.preventDefault();
              void openOutside(href);
              onOpen?.();
            }
          : undefined
      }
    >
      {children}
    </a>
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
      queryClient.clear();
      // Nothing one person queued is sent under the next person's session.
      await clearQueues().catch(() => undefined);
      location.assign(signedOutHref(location));
    } catch (failure) {
      toast(
        failure instanceof Error ? failure.message : "Unable to sign out.",
        "error",
      );
      setPending(false);
    }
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
      <RotateCw size={16} aria-hidden /> Retry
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
  const { pathname, searchStr } = useLocation();
  useEffect(() => {
    location.replace(signInUrl(pathname + searchStr));
  }, [pathname, searchStr]);
  return (
    <AccessCard title="Sign in">
      <Pending page />
    </AccessCard>
  );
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
  denial: Error;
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
      installUrl={members.data.installUrl}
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

function OwnProfileRedirect({
  guild,
  to = "/profile",
}: {
  guild: string;
  to?:
    | "/profile"
    | "/games"
    | "/settings"
    | "/sessions"
    | typeof playerPaths.profile;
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
      search: scopedSearch(search, guild),
      replace: true,
    });
  }, [guild, navigate, search, to]);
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
  const redirected = useRef(false);
  useEffect(() => {
    if (redirected.current) return;
    redirected.current = true;
    const scoped = scopedSearch(search, guild);
    const home = () =>
      void navigate({ to: "/apps/gameday", search: scoped, replace: true });
    if (!gameId) return home();
    // An old link names a game of any team; Game Day opens it only when it is the person's own.
    get("/api/gameday/game", { guild, values: { id: gameId } }).then(
      () =>
        void navigate({
          to: "/apps/gameday/$gameId",
          params: { gameId },
          search: scoped,
          replace: true,
        }),
      home,
    );
  }, [guild, gameId, navigate, search]);
  return <Pending page />;
}

/** The launcher has no server of its own: it lists every server's apps. */
export function Workspace() {
  // The committed match, not the pending location: the old page must stay
  // inside its scope until the launcher replaces it.
  const launcher = useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === "/apps"),
  });
  return (
    <>
      <LegacyHostNotice />
      {launcher ? <Outlet /> : <WorkspaceScope />}
    </>
  );
}

function WorkspaceScope() {
  const { pathname, searchStr } = useLocation();
  const search = useSearch({ strict: false });
  const self = pathname === "/profile" && !search.id;
  // Game Day and the Player app run bare, outside the dashboard.
  const gameday = /^\/apps\/(gameday|player)(\/|$)/.test(pathname);
  const scanner =
    pathname === "/apps/sharpening" || /^\/s\//i.test(pathname) || gameday;
  const directScan = /^\/s\//i.test(pathname);
  const host = useQuery({
    queryKey: ["activity"],
    queryFn: () => hostSession().then((result) => result?.guildId ?? null),
    enabled: embedded,
    staleTime: Infinity,
  });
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
  const available = needMembers ? (members.data?.servers ?? []) : servers;
  const remembered = rememberedServer();
  const selected = wanted
    ? available.find((item) => item.id === wanted)
    : (available.find((item) => item.id === remembered) ?? available[0]);
  // A printed label owns its server. Never start a profile read for a guess while resolving it.
  const guild = embedded
    ? host.data || ""
    : directScan && !label.isSuccess
      ? ""
      : selected?.id || "";
  const refreshMembership = useMembershipRefresh(
    "servers",
    !guild && needMembers && members.isSuccess,
  );
  // A staff listing can predate a role change. Verify this viewer before opening a page.
  const own = useQuery({
    ...profileQuery(guild),
    enabled: Boolean(guild),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  // An already-open game keeps its offline queue mounted through a network outage.
  // A fresh denial or a different server always goes through access recovery.
  const verified = useRef("");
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

  useEffect(() => {
    if (self && !embedded && error instanceof ApiError && error.status === 401)
      location.replace(signInUrl(pathname + searchStr));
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
        home={!self}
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
    return (
      <AccessCard title="Sharpen">
        {embedded ? <Launch loading={host.isSuccess} /> : <Pending page />}
      </AccessCard>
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
        installUrl={operators.data?.installUrl ?? members.data?.installUrl}
        retry={refreshMembership}
        profile={!self}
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
    administrator,
    manager,
    operator,
    scheduler,
    enabledModules,
    server,
    servers: servers.filter((item) => item.operator),
  };
  const key = profileAccessKey(own.data);
  // My own profile is the Player app's Profile, for anyone who holds the app.
  if (self && own.data?.player)
    return <OwnProfileRedirect guild={guild} to={playerPaths.profile} />;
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
        <DashboardShell
          servers={available}
          viewer={own.data}
          settingsOpen={settingsOpen}
        >
          <Empty
            action={
              <>
                <Link
                  className="button"
                  to={ownProfilePath(own.data?.player)}
                  search={scopedSearch(search, guild)}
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
    teamOn: moduleOn(own.data, "team"),
    iceOn: moduleOn(own.data, "stick-puck"),
  });
  // Scheduling is a complete destination even without private session or management access.
  if (
    !operator &&
    scheduler &&
    !embedded &&
    (pathname === "/dashboard" || pathname === "/") &&
    (!manager || (!moduleOn(scope, "team") && !moduleOn(scope, "stick-puck")))
  )
    return <OwnProfileRedirect guild={guild} to="/sessions" />;
  if (
    pathname === "/" &&
    !operator &&
    !managerHome &&
    settingsOpen &&
    !embedded
  )
    return <OwnProfileRedirect guild={guild} to="/settings" />;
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
    return <OwnProfileRedirect guild={guild} />;
  if (scanner)
    return (
      <WorkspaceContext.Provider key={key} value={scope}>
        {/^\/apps\/gameday(\/|$)/.test(pathname) ? (
          <GamedayTours guild={guild}>
            <Outlet />
          </GamedayTours>
        ) : (
          <Outlet />
        )}
      </WorkspaceContext.Provider>
    );
  return (
    <WorkspaceContext.Provider key={key} value={scope}>
      <Tours>
        <DashboardShell
          servers={available}
          viewer={own.data}
          settingsOpen={settingsOpen}
          gameday={gamedayOnly}
        >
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
function Tours({ children }: { children: ReactNode }) {
  const scope = useWorkspace();
  const { guild, administrator, operator, scheduler, manager } = scope;
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  const { team } = useTeamScope();
  if (!operator && !manager) return <>{children}</>;
  return (
    <TourProvider
      guild={guild}
      administrator={administrator}
      operator={operator}
      manager={manager}
      scheduler={scheduler}
      reach={(path) => dashboardOpens(path, scope)}
      open={(to) =>
        navigate({ to, search: linkSearch(search, guild, to, team) })
      }
    >
      {children}
    </TourProvider>
  );
}

/** Game Day's own tour, kept running across its game pages. */
function GamedayTours({
  guild,
  children,
}: {
  guild: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Search;
  return (
    <TourProvider
      guild={guild}
      surface="gameday"
      operator={false}
      manager={false}
      reach={() => true}
      open={() =>
        navigate({ to: "/apps/gameday", search: scopedSearch(search, guild) })
      }
    >
      {children}
    </TourProvider>
  );
}

type Destination = NavItem | typeof apps | typeof profile;
const apps = { to: "/apps", label: MY_APPS, icon: LayoutGrid } as const;
const profile = {
  to: "/profile" as "/profile" | typeof playerPaths.profile,
  label: MY_PROFILE,
  icon: CircleUser,
} as const;

/** One module's links under its heading; the heading names the group and is neither a link nor focusable. */
function NavigationGroup({
  group,
  children,
}: {
  group: NavGroup;
  children: (item: NavItem) => ReactNode;
}) {
  const id = useId();
  const list = (
    <ul>
      {group.items.map((item) => (
        <li key={item.to}>{children(item)}</li>
      ))}
    </ul>
  );
  if (!group.heading) return list;
  return (
    // A fieldset would be a form control group; this is a labelled group of links.
    // biome-ignore lint/a11y/useSemanticElements: no semantic element names a group of links
    <div role="group" aria-labelledby={id} className="nav-group">
      <p id={id} className="nav-heading">
        {group.heading}
      </p>
      {list}
    </div>
  );
}

function NavigationLink({
  item,
  onClick,
  className = "",
  photo,
  profileId,
}: {
  item: Destination;
  onClick?: () => void;
  className?: string;
  photo?: { name: string; id: string; avatar?: string | null };
  profileId?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname, hash } = useLocation();
  // The team in view travels only to the pages that use it.
  const { team } = useTeamScope();
  if (embedded && item === scan)
    return (
      <ExternalLink
        className={`nav-link ${className}`}
        href={appHref(`/apps/sharpening?guild=${guild}`)}
        onOpen={onClick}
      >
        <ScanLine size={18} aria-hidden />
        <span>Scan</span>
      </ExternalLink>
    );
  return (
    <Link
      to={item.to}
      replace={hash === "menu"}
      search={linkSearch(
        search,
        guild,
        item.to,
        team,
        item === apps
          ? { from: "app" }
          : item.to === "/labels" && profileId
            ? { id: profileId }
            : {},
      )}
      activeOptions={{ exact: item !== settings, includeSearch: false }}
      onClick={onClick}
      className={`nav-link ${className}`}
      aria-current={isCurrent(item.to, pathname) ? "page" : undefined}
    >
      {photo?.avatar ? (
        <Avatar
          name={photo.name}
          src={`/avatars/${photo.id}/${photo.avatar}.png`}
        />
      ) : (
        <item.icon size={18} aria-hidden />
      )}
      <span>{item.label}</span>
    </Link>
  );
}

/** One read of the team module's overview; the menu and the League route share its query. */
const readTeamOverview = (guild: string, signal?: AbortSignal) =>
  get<{
    manager: boolean;
    players: boolean;
    games: boolean;
    league: boolean;
    teams: { id: string; name: string; rank: string }[];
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
 * the scope by listing itself in `TEAM_SCOPED` (navigation.ts), gating its query with `enabled: ready`,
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

/** All teams, or one team; shown only when the server has more than one. */
function TeamControl({ teams }: { teams: { id: string; name: string }[] }) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { team: scope } = useTeamScope();
  if (teams.length < 2) return null;
  const everyone = (
    <span className="actions">
      <span className="crest-stack">
        {teams.slice(0, 3).map((team) => (
          <Crest key={team.id} team={team} size={22} decorative />
        ))}
      </span>
      All teams
    </span>
  );
  const one = (team: { id: string; name: string }) => (
    <span className="actions">
      <Crest team={team} size={22} decorative />
      {team.name}
    </span>
  );
  return (
    <SelectField
      className="team-control"
      label="Team"
      hideLabel
      value={scope}
      onValueChange={(value) => {
        void navigate({
          to: pathname,
          search: {
            ...search,
            team: value && value !== "all" ? value : undefined,
          },
          resetScroll: false,
        });
      }}
      options={[
        { value: "all", label: "All teams", content: everyone },
        ...teams.map((team) => ({
          value: team.id,
          label: team.name,
          content: one(team),
        })),
      ]}
      renderValue={(value) =>
        value === "all"
          ? everyone
          : one(
              teams.find((team) => team.id === value) ??
                teams[0] ?? { id: "", name: "" },
            )
      }
    />
  );
}

/** The phone's tab bar: the top destinations and More, which opens the rest. */
function TabBar({
  tabs,
  onMore,
  moreCurrent,
  moreOpen,
}: {
  tabs: NavItem[];
  onMore: () => void;
  moreCurrent: boolean;
  moreOpen: boolean;
}) {
  return (
    <nav className="tab-bar" aria-label="Dashboard">
      {tabs.map((item) => (
        <NavigationLink key={item.to} item={item} className="tab" />
      ))}
      <button
        type="button"
        className="nav-link tab"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        data-status={moreCurrent ? "active" : undefined}
        onClick={onMore}
      >
        <Ellipsis size={18} aria-hidden />
        <span>More</span>
      </button>
    </nav>
  );
}

function DashboardShell({
  servers,
  children,
  viewer,
  settingsOpen,
  gameday,
}: {
  servers: Server[];
  children: ReactNode;
  settingsOpen: boolean;
  gameday?: boolean;
  viewer: ProfileContext;
}) {
  const scope = useWorkspace();
  const { guild, operator, manager, scheduler, server } = scope;
  const shell = hasDashboardShell(scope);
  const { team } = useTeamScope();
  const teamsOn = useTeamOverview(guild);
  const on = (id: ModuleId) => moduleOn(scope, id);
  const navigation = operatorGroups({
    scheduler,
    manager,
    operator,
    sharpening: on("sharpening"),
    ice: on("stick-puck"),
    teams: {
      on: on("team"),
      players: !!teamsOn.data?.players,
      manager: !!teamsOn.data?.manager,
      league: !!teamsOn.data?.league,
    },
  });
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { pathname, hash } = useLocation();
  const router = useRouter();
  const menu = hash === "menu";
  function setMenu(open: boolean) {
    if (open === menu) return;
    if (!open && router.history.canGoBack()) {
      router.history.back();
      return;
    }
    void navigate({
      to: pathname,
      search,
      hash: open ? "menu" : "",
      replace: !open,
      resetScroll: false,
    });
  }
  const [refreshing, setRefreshing] = useState(false);
  const more = menu;
  // The sheet opens on its list, not on a destination, so no page looks selected.
  const moreNav = useRef<HTMLElement>(null);
  const { pending: signingOut, signOut } = useSignOut();
  const user = viewer.profile;
  const mine = { ...profile, to: ownProfilePath(viewer.player) };
  // In the Activity the apps are one tap from the navigation, for anyone who has one.
  const appList = useQuery({ ...appsQuery(), enabled: embedded });
  // Someone who holds Game Day and no dashboard page gets there from the navigation.
  const appsLink = gameday || (embedded && Boolean(appList.data?.apps.length));
  const photo = user && {
    name: user.discord_name,
    id: user.discord_id,
    avatar: user.avatar,
  };
  async function refresh() {
    setRefreshing(true);
    try {
      // Check access first. Refreshing all queries in parallel could replay a now-private read.
      const own = profileQuery(guild);
      const current = await queryClient.fetchQuery({ ...own, staleTime: 0 });
      if (profileAccessKey(current) !== profileAccessKey(viewer)) return;
      await queryClient.invalidateQueries({
        queryKey: workspaceKey(guild),
        predicate: ({ queryKey }) =>
          queryKey[2] !== "profile" || queryKey[3] !== "self",
      });
      toast("Updated.");
    } catch {
      // The active profile observer renders the failure and retry.
    } finally {
      setRefreshing(false);
    }
  }
  const app = shell ? "dashboard" : "player";
  const brandPage =
    manager && !operator && !on("team") && !on("stick-puck")
      ? "/settings"
      : shell
        ? (navigation[0]?.items.find((item) => item.to !== "/sync-history")
            ?.to ?? mine.to)
        : mine.to;
  const brand = (
    <Brand
      app={app}
      to={brandPage}
      search={linkSearch(search, guild, brandPage, team)}
    />
  );
  const selectServer = (id: string) => {
    rememberServer(id);
    void navigate({
      to: switchedPage(pathname, search),
      search: scopedSearch(search, id),
      replace: menu,
    });
  };
  const canSwitchServer = !embedded && servers.length > 1;
  const serverPicker = canSwitchServer ? (
    <SelectField
      className="server-picker"
      label="Server"
      hideLabel
      value={guild}
      onValueChange={(value) => {
        if (value && value !== guild) selectServer(value);
      }}
      options={servers.map((item) => ({
        value: item.id,
        label: item.name,
        content: (
          <span className="actions">
            <Avatar name={item.name} src={item.icon} size={26} />
            {item.name}
          </span>
        ),
      }))}
      renderValue={() => (
        <span className="actions">
          {server && <Avatar name={server.name} src={server.icon} size={26} />}
          <span>{server?.name ?? "Server"}</span>
        </span>
      )}
    />
  ) : (
    server && (
      <span className="server-name actions">
        <Avatar name={server.name} src={server.icon} size={24} />
        <span>{server.name}</span>
      </span>
    )
  );
  const signOutButton = !embedded && (
    <IconButton
      className="utility-signout"
      label="Sign out"
      variant="quiet"
      disabled={signingOut}
      onClick={signOut}
    >
      <LogOut size={18} aria-hidden />
    </IconButton>
  );
  if (!shell) {
    // My apps alone fits the header; more links than that move into the Menu at phone width.
    const hasLinks =
      !!teamsOn.data?.games ||
      !!teamsOn.data?.players ||
      !!teamsOn.data?.manager ||
      settingsOpen;
    return (
      <Dialog.Root open={menu} onOpenChange={setMenu}>
        <div
          className={
            hasLinks
              ? "app-shell app-shell--member"
              : "app-shell app-shell--member app-shell--bare"
          }
        >
          <a className="skip-link" href="#main">
            Skip to content
          </a>
          <header className="utility member-header">
            {brand}
            <div className="utility-context">{serverPicker}</div>
            <nav className="member-links" aria-label="Pages">
              {teamsOn.data?.games && (
                <NavigationLink item={games} className="member-apps" />
              )}
              {teamsOn.data?.players && (
                <NavigationLink item={players} className="member-apps" />
              )}
              {teamsOn.data?.manager && (
                <NavigationLink item={people} className="member-apps" />
              )}
              {appsLink && (
                <NavigationLink item={apps} className="member-apps" />
              )}
              {settingsOpen && (
                <NavigationLink item={settings} className="member-apps" />
              )}
            </nav>
            {signOutButton}
            {hasLinks && (
              <Dialog.Trigger
                render={<Button className="menu-trigger" variant="quiet" />}
              >
                <Menu size={18} aria-hidden /> Menu
              </Dialog.Trigger>
            )}
          </header>
          <main id="main" className="page" tabIndex={-1}>
            {children}
          </main>
          <Dialog.Portal>
            <Dialog.Backdrop className="scrim" />
            <Dialog.Popup className="mobile-navigation">
              <header className="mobile-navigation-heading">
                <Dialog.Title>Menu</Dialog.Title>
                <Dialog.Close
                  render={<IconButton label="Close menu" variant="quiet" />}
                >
                  <X size={20} aria-hidden />
                </Dialog.Close>
              </header>
              <div className="mobile-navigation-body">
                <nav aria-label="Pages" className="menu-links">
                  <ul>
                    {teamsOn.data?.games && (
                      <li>
                        <NavigationLink item={games} />
                      </li>
                    )}
                    {teamsOn.data?.players && (
                      <li>
                        <NavigationLink item={players} />
                      </li>
                    )}
                    {teamsOn.data?.manager && (
                      <li>
                        <NavigationLink item={people} />
                      </li>
                    )}
                    {appsLink && (
                      <li>
                        <NavigationLink item={apps} />
                      </li>
                    )}
                    {settingsOpen && (
                      <li>
                        <NavigationLink item={settings} />
                      </li>
                    )}
                  </ul>
                </nav>
                <div className="menu-account">
                  {serverPicker}
                  {!embedded && (
                    <Button
                      className="menu-action"
                      variant="quiet"
                      onClick={signOut}
                      disabled={signingOut}
                    >
                      <LogOut size={18} aria-hidden /> Sign out
                    </Button>
                  )}
                </div>
              </div>
            </Dialog.Popup>
          </Dialog.Portal>
        </div>
      </Dialog.Root>
    );
  }
  const { tabs, rest } = phoneTabs(navigation);
  const teamControl = teamsOn.data?.manager && teamScoped(pathname) && (
    <TeamControl teams={teamsOn.data.teams} />
  );
  const galleryParams = new URLSearchParams();
  for (const [key, value] of Object.entries(scopedSearch(search, guild)))
    if (value) galleryParams.set(key, value);
  const resourceLinks = (
    <nav className="legal" aria-label="Resources">
      <a href={`/emojis?${galleryParams}`}>Emojis</a>
      {embedded ? (
        <>
          <ExternalLink href={appHref("/terms")}>Terms</ExternalLink>
          <ExternalLink href={appHref("/privacy")}>Privacy</ExternalLink>
        </>
      ) : (
        <>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
        </>
      )}
    </nav>
  );
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <AppHeader
        app={app}
        title="Home"
        utility
        home={{
          to: brandPage,
          search: linkSearch(search, guild, brandPage, team),
        }}
      >
        {canSwitchServer && (
          <div className="utility-context">{serverPicker}</div>
        )}
        {teamControl}
        <div className="utility-actions">
          <IconButton
            label="Refresh"
            variant="quiet"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RotateCw size={18} aria-hidden />
          </IconButton>
          <NavigationLink
            item={mine}
            className="utility-profile"
            photo={photo}
          />
          {signOutButton}
        </div>
      </AppHeader>
      <aside className="sidebar">
        <nav aria-label="Dashboard" className="sidebar-nav">
          {appsLink && (
            <ul>
              <li>
                <NavigationLink item={apps} />
              </li>
            </ul>
          )}
          {navigation.map((group) => (
            <NavigationGroup
              key={`${group.module}-${group.items[0]?.to}`}
              group={group}
            >
              {(item) => <NavigationLink item={item} />}
            </NavigationGroup>
          ))}
        </nav>
        {resourceLinks}
      </aside>
      <main id="main" className="page" tabIndex={-1}>
        {children}
      </main>
      <TabBar
        tabs={tabs}
        moreCurrent={
          !tabs.some((item) => isCurrent(item.to, pathname)) &&
          (rest.some((group) =>
            group.items.some((item) => isCurrent(item.to, pathname)),
          ) ||
            isCurrent(mine.to, pathname) ||
            isCurrent(apps.to, pathname))
        }
        moreOpen={more}
        onMore={() => setMenu(true)}
      />
      {more && (
        <Sheet
          title="More"
          onClose={() => setMenu(false)}
          initialFocus={moreNav}
        >
          <div className="more-menu">
            <nav
              aria-label="More"
              className="menu-links"
              ref={moreNav}
              tabIndex={-1}
            >
              {rest.map((group) => (
                <NavigationGroup
                  key={`${group.module}-${group.items[0]?.to}`}
                  group={group}
                >
                  {(item) => (
                    <NavigationLink
                      item={item}
                      profileId={
                        pathname === "/profile"
                          ? search.id || user?.discord_id
                          : undefined
                      }
                    />
                  )}
                </NavigationGroup>
              ))}
              <ul>
                {appsLink && (
                  <li>
                    <NavigationLink item={apps} />
                  </li>
                )}
                <li>
                  <NavigationLink item={mine} photo={photo} />
                </li>
              </ul>
            </nav>
            <div className="menu-account">
              {serverPicker}
              <Button
                className="menu-action"
                variant="quiet"
                disabled={refreshing}
                onClick={() => void refresh()}
              >
                <RotateCw size={18} aria-hidden /> Refresh
              </Button>
              {!embedded && (
                <Button
                  className="menu-action"
                  variant="quiet"
                  onClick={signOut}
                  disabled={signingOut}
                >
                  <LogOut size={18} aria-hidden /> Sign out
                </Button>
              )}
            </div>
            {resourceLinks}
          </div>
        </Sheet>
      )}
    </div>
  );
}
