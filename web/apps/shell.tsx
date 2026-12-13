import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ChevronDown, ChevronLeft, CircleUserRound } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { MY_PROFILE } from "../../src/copy";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../../src/core/app-names";
import { activeTeamColor, type TeamColor } from "../../src/core/theme";
import { Crest, clubCrest, JerseyDisc, useActiveRule } from "../brand";
import { appHref, appsQuery, embedded, type Server } from "../client";
import { useOwnProfilePath } from "../own-profile";
import { accessLost } from "../query-client";
import type { playerPaths } from "../routes";
import { type ProductTheme, useProductTheme } from "../theme";
import { Empty, Failure, Pending, Sheet } from "../ui";
import {
  MembershipActions,
  scopedSearch,
  useMembershipRefresh,
  useWorkspace,
} from "../workspace";
import { ChoiceDialog } from "./choice-dialog";
import { AppLinks, MyAppsLink, plainClick, useAppDirectory } from "./directory";
import { ServerChoice, ServerLabel } from "./server-choice";
import { ThemeButton } from "./theme-picker";

export type GameBack = {
  label?: string;
  replace?: boolean;
  search: Record<string, string | undefined>;
} & (
  | {
      to:
        | "/apps/gameday"
        | (typeof playerPaths)[
            | "home"
            | "games"
            | "schedule"
            | "profile"
            | "sharpening"];
      params?: never;
    }
  | { to: "/apps/gameday/team/$view"; params: { view: "calendar" } }
  | { to: typeof playerPaths.person; params: { personId: string } }
);
export type HeaderTeam = {
  name: string;
  logo?: string | null;
  color?: string | null;
};
type Interface = AppId | "launcher";
declare module "@tanstack/react-router" {
  interface HistoryState {
    appChooser?: "apps" | "server";
  }
}

// A header can also have navigation while a screen has its own action dock.
// One hidden bar or side rail must never reset the other bar's clearance.
const bottomBars = new Set<HTMLElement>();
function measureBottomBars() {
  let height = 0;
  for (const bar of bottomBars) {
    const style = getComputedStyle(bar);
    if (
      (style.position === "fixed" || style.position === "absolute") &&
      style.bottom === "0px" &&
      style.visibility === "visible" &&
      !style.flexDirection.startsWith("column")
    )
      height = Math.max(height, bar.offsetHeight);
  }
  const root = document.documentElement.style;
  if (height) root.setProperty("--app-nav-clearance", `${height}px`);
  else root.removeProperty("--app-nav-clearance");
}

function observeBottomBar(bar: HTMLElement | null) {
  if (!bar) return;
  bottomBars.add(bar);
  const observer = new ResizeObserver(measureBottomBars);
  observer.observe(bar, { box: "border-box" });
  measureBottomBars();
  return () => {
    observer.disconnect();
    bottomBars.delete(bar);
    measureBottomBars();
  };
}

/** One set of links, in the header when it fits and at the foot on smaller screens. */
export function AppNav({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => observeBottomBar(nav.current), []);
  useActiveRule(nav, "page");
  return (
    <nav className="app-nav" aria-label={label} ref={nav}>
      {children}
    </nav>
  );
}

/** Put inside a context button or link when the user can change the selection. */
export function HeaderTeamLabel({
  team,
  switchable = false,
}: {
  team: HeaderTeam;
  switchable?: boolean;
}) {
  return (
    <span className="header-team" title={team.name}>
      <Crest team={clubCrest(team)} size={22} decorative />
      <span>{team.name}</span>
      {switchable && <ChevronDown size={15} aria-hidden />}
    </span>
  );
}

/** The account trigger owns its accessible name and destination. */
export function HeaderIdentity({ number }: { number?: string | null }) {
  return number ? (
    <JerseyDisc number={number} size={32} />
  ) : (
    <CircleUserRound size={22} aria-hidden />
  );
}

/** Server-wide surfaces use the number agreed across current teams. */
function useRegistrations() {
  const { data } = useQuery(appsQuery());
  return data?.apps.find((app) => app.id === "player")?.servers;
}

/** Voice control can use the destination or the exact jersey shown. */
export function AccountLink({
  number,
  profile,
}: {
  number?: string | null;
  profile: ReturnType<typeof useOwnProfilePath>;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const destination = embedded ? MY_PROFILE : "Account";
  const identity = (
    <>
      <span className="sr-only">{destination}</span>
      <HeaderIdentity number={number} />
    </>
  );
  return embedded ? (
    <Link title={destination} to={profile} search={scopedSearch(search, guild)}>
      {identity}
    </Link>
  ) : (
    <a title={destination} href={appHref(`/signin?guild=${guild}`)}>
      {identity}
    </a>
  );
}

export function StaffIdentity() {
  const { guild } = useWorkspace();
  const profile = useOwnProfilePath(guild);
  const selected = useRegistrations()?.find((item) => item.guildId === guild);
  return <AccountLink profile={profile} number={selected?.identity?.number} />;
}

/** The caller supplies only servers this workspace admits, never all player memberships. */
export function StaffServer({
  servers,
  onSelect,
}: {
  servers: readonly Server[];
  onSelect: (id: string) => void;
}) {
  const { guild, server } = useWorkspace();
  const registrations = useRegistrations();
  const current = server ?? servers.find((item) => item.id === guild);
  if (!current) return null;
  const label = (
    <HeaderTeamLabel team={{ name: current.name, logo: current.icon }} />
  );
  if (embedded || servers.length < 2) return label;
  const choices = servers.map(({ id, name, icon }) => ({
    guildId: id,
    name,
    icon: icon ?? null,
    identity: registrations?.find((item) => item.guildId === id)?.identity,
  }));
  return (
    <ServerChoice
      servers={choices}
      selected={choices.find((item) => item.guildId === guild)}
      label={label}
      onChange={onSelect}
    />
  );
}

const appName = (app: Interface) =>
  app === "launcher" ? "Sharpen" : APP_NAMES[app];

export function AppMark({ app }: { app: Interface }) {
  return (
    <>
      <img
        className="app-header-mark"
        src={interfaceMarkPath(app, "snow")}
        width="28"
        height="28"
        alt=""
      />
      <strong>{appName(app)}</strong>
    </>
  );
}

/** Until the workspace is known, only the requested app is safe to show. */
export function AppPending({ app }: { app: AppId }) {
  useProductTheme(app);
  return (
    <main aria-label={appName(app)}>
      <header className="app-header" aria-hidden>
        <span className="app-wordmark">
          <AppMark app={app} />
        </span>
      </header>
      <div className="app-content">
        <Pending page />
      </div>
    </main>
  );
}

const SWITCH_APPS = "Switch apps";

function AppChooser({
  app,
  theme,
  anchor,
  serverOpen,
  chooseServer,
  dismiss,
}: {
  app: AppId;
  theme: ProductTheme;
  anchor: RefObject<HTMLAnchorElement | null>;
  serverOpen: boolean;
  chooseServer: () => void;
  dismiss: () => void;
}) {
  const { guild, server } = useWorkspace();
  const [selected, setSelected] = useState(guild);
  const { clubs, list, error, pendingCount } = useAppDirectory(selected);
  const { setDifferentClub } = theme;
  useLayoutEffect(() => {
    setDifferentClub(selected !== guild);
    return () => setDifferentClub(false);
  }, [selected, guild, setDifferentClub]);
  const club = clubs.find(({ guildId }) => guildId === selected);
  const retry = useMembershipRefresh("apps", !!list && !club);
  const fallback = !list && !accessLost(error) && server && selected === guild;
  const canSwitch = clubs.length > (club ? 1 : 0);
  useEffect(() => {
    // If the open server list is revoked, retire its history entry as well.
    if (serverOpen && !canSwitch && (error || list)) dismiss();
  }, [serverOpen, canSwitch, error, list, dismiss]);
  return (
    <ChoiceDialog
      title={SWITCH_APPS}
      anchor={anchor}
      onClose={dismiss}
      focusKey={
        error || (list && !club) ? "retry" : club ? selected : "pending"
      }
      heading={
        <>
          {clubs.length ? (
            <ServerChoice
              selected={club}
              servers={clubs}
              onChange={setSelected}
              chooser={{
                anchor,
                open: serverOpen,
                show: chooseServer,
                close: dismiss,
              }}
            />
          ) : fallback ? (
            <ServerLabel
              server={{ name: server.name, icon: server.icon ?? null }}
            />
          ) : (
            <h1>{SWITCH_APPS}</h1>
          )}
          <ThemeButton theme={theme} />
        </>
      }
    >
      {error ? (
        <Failure error={error} action={<MembershipActions retry={retry} />} />
      ) : !list ? (
        <>
          <p className="sr-only" role="status" tabIndex={-1}>
            Loading…
          </p>
          <ul className="app-list" aria-busy="true" aria-hidden inert>
            {Object.keys(APP_NAMES)
              .slice(0, pendingCount || 1)
              .map((key) => (
                <li key={key}>
                  <span className="choice-placeholder" />
                </li>
              ))}
          </ul>
        </>
      ) : !club ? (
        <Empty action={<MembershipActions retry={retry} />}>
          Server unavailable.
        </Empty>
      ) : (
        <AppLinks
          club={club}
          current={selected === guild ? app : undefined}
          dismiss={dismiss}
        />
      )}
      <MyAppsLink guild={selected} chooser />
    </ChoiceDialog>
  );
}

function AppSwitcher({ app, theme }: { app: AppId; theme: ProductTheme }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const anchor = useRef<HTMLAnchorElement>(null);
  const router = useRouter();
  const dismiss = useCallback(() => router.history.back(), [router]);
  const layer = useLocation({
    select: (location) => location.state.appChooser,
  });
  // Done dismisses both the picker and chooser. When both native dialogs
  // close together the browser can lose the return target of the inner one.
  const hadChooser = useRef(false);
  useLayoutEffect(() => {
    if (
      !layer &&
      hadChooser.current &&
      document.activeElement === document.body
    )
      anchor.current?.focus({ preventScroll: true });
    hadChooser.current = !!layer;
  }, [layer]);
  // Leave the task URL and its filters untouched. Back dismisses one chooser at a time.
  const show = (next: "apps" | "server") =>
    void router.navigate({
      to: ".",
      search: true,
      hash: true,
      state: (state) => ({ ...state, appChooser: next }),
      resetScroll: false,
      hashScrollIntoView: false,
    });
  return (
    <div className="app-switcher">
      <Link
        ref={anchor}
        className="app-wordmark"
        aria-label={`${appName(app)}, ${SWITCH_APPS}`}
        title={SWITCH_APPS}
        aria-haspopup="dialog"
        aria-expanded={!!layer}
        to="/apps"
        search={scopedSearch(search, guild, { from: "app" })}
        preload={false}
        onClick={(event) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          show("apps");
        }}
      >
        <AppMark app={app} />
        <ChevronDown size={15} aria-hidden />
      </Link>
      {layer && (
        <AppChooser
          key={guild}
          app={app}
          theme={theme}
          anchor={anchor}
          serverOpen={layer === "server"}
          chooseServer={() => show("server")}
          dismiss={dismiss}
        />
      )}
    </div>
  );
}

export function AppHeader({
  app,
  title: fallback,
  team: selected,
  themeTeams,
  themeTeamId,
  back,
  children,
  utility,
  nav,
  context,
  identity,
}: {
  app: Interface;
  title?: string;
  team?: HeaderTeam;
  themeTeams?: readonly TeamColor[];
  themeTeamId?: string | null;
  back?: GameBack;
  children?: ReactNode;
  utility?: boolean;
  nav?: ReactNode;
  context?: ReactNode;
  identity?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const staff = app === "dashboard" || app === "sharpening";
  const grants = useQuery({
    ...appsQuery(),
    enabled: staff && !selected && context === undefined,
  });
  const grant = grants.isSuccess
    ? grants.data.apps
        .find((item) => item.id === app)
        ?.servers.find((server) => server.guildId === guild)
    : undefined;
  const teams = staff ? grant?.teams : undefined;
  // The selected page determines the team. A directory refresh may revoke
  // the app or one of the captain's teams while that page is still open.
  const eligible =
    app === "gameday" && grant?.teams
      ? themeTeams?.filter(({ id }) =>
          grant.teams?.some((team) => team.id === id),
        )
      : (themeTeams ?? teams);
  const theme = useProductTheme(
    app,
    grant ? activeTeamColor(eligible, themeTeamId) : undefined,
  );
  const team = selected ?? (teams?.length === 1 ? teams[0] : undefined);
  const title = team?.name ?? (teams && teams.length > 1 ? "Home" : fallback);
  const Heading = utility ? "span" : "h1";
  return (
    <header
      className={utility ? "app-header utility" : "app-header"}
      data-tour-clear
    >
      {back && (
        <Link
          className="button button--quiet icon-button"
          aria-label={back.label ? `Back to ${back.label}` : "Back"}
          title={back.label ? `Back to ${back.label}` : "Back"}
          to={back.to}
          params={back.params}
          search={back.search}
          replace={back.replace}
        >
          <ChevronLeft size={20} aria-hidden />
        </Link>
      )}
      {app === "launcher" ? (
        <span className="app-wordmark">
          <AppMark app={app} />
        </span>
      ) : (
        <AppSwitcher app={app} theme={theme} />
      )}
      {nav}
      {context !== undefined ? (
        context && <div className="app-context">{context}</div>
      ) : (
        <>
          {team && <Crest team={clubCrest(team)} size={22} decorative />}
          {title && (
            <Heading
              className={
                app !== "launcher" && title === APP_NAMES[app]
                  ? "sr-only"
                  : "app-header-title"
              }
            >
              {title}
            </Heading>
          )}
        </>
      )}
      {children}
      {app === "launcher" && <ThemeButton theme={theme} />}
      {identity && <div className="app-identity">{identity}</div>}
    </header>
  );
}

/** The page scrolls between the header and navigation. Use .app-content inside for inset sections. */
export function AppPage({ className = "", ...props }: ComponentProps<"div">) {
  return (
    <div
      id="app-content"
      tabIndex={-1}
      {...props}
      className={`app-page app-page--flow ${className}`}
    />
  );
}

export function AppSheetTitle({ app, title }: { app: AppId; title: string }) {
  return (
    <div className="app-sheet-title">
      <img
        src={interfaceMarkPath(app, "snow")}
        width="28"
        height="28"
        alt={APP_NAMES[app]}
      />
      <strong>{title}</strong>
    </div>
  );
}

/** The app frame. The dock is for screens with a dedicated action in place of navigation. */
export function AppShell({
  app,
  title,
  label,
  header,
  dock,
  options,
  children,
}: {
  app: Interface;
  title: string;
  label: string;
  header?: ReactNode;
  dock?: ReactNode;
  options?: { title: string; onClose: () => void; children: ReactNode };
  children?: ReactNode;
}) {
  const { guild } = useWorkspace();
  return (
    <main className="app" id="main" data-app={app} aria-label={label}>
      {app !== "launcher" && (
        <a className="skip-link" href="#app-content">
          Skip to content
        </a>
      )}
      {header ?? (app !== "launcher" && <AppHeader app={app} title={title} />)}
      {children}
      {dock && (
        <div className="app-dock" ref={observeBottomBar}>
          {dock}
        </div>
      )}
      {options && (
        <Sheet
          title={options.title}
          onClose={options.onClose}
          titleContent={
            app !== "launcher" && (
              <AppSheetTitle app={app} title={options.title} />
            )
          }
        >
          {options.children}
          <MyAppsLink guild={guild} />
        </Sheet>
      )}
    </main>
  );
}
