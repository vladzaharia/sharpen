import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  Ban,
  ChevronDown,
  ChevronLeft,
  Compass,
  LogOut,
  RefreshCw,
} from "lucide-react";
import {
  createContext,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Frame,
  FrameHeader,
  ListRow,
  Portal,
  RowList,
} from "../../packages/ui/src";
import { BLOCKED_PEOPLE, TOUR_COPY } from "../../src/copy";
import { APP_NAMES, type AppId } from "../../src/core/app-names";
import { nativeUpdateHref } from "../../src/core/native-client";
import { activeTeam, type TeamColor } from "../../src/core/theme";
import { AccountActions } from "../account-actions";
import { Crest, clubCrest } from "../brand";
import { appsQuery, embedded, type Server } from "../client";
import { appWindow } from "../hosts";
import { ProductIcon } from "../product-icon";
import { accessRefused } from "../query-client";
import { playerPaths } from "../routes";
import { AccountTheme } from "../shell/account/context";
import { ThemeButton } from "../shell/account/theme-button";
import { ServerChoice, ServerLabel } from "../shell/apps";
import { announceHoliday, type ProductTheme, useProductTheme } from "../theme";
import { useTours } from "../tour/context";
import { Button, Empty, Failure, Pending, Sheet } from "../ui";
import {
  MembershipActions,
  scopedSearch,
  useMembershipRefresh,
  useSignOut,
  useWorkspace,
} from "../workspace";
import { ChoiceDialog } from "./choice-dialog";
import { siteClear } from "./device/bridge";
import {
  AppLinks,
  ClubProfileLink,
  MyAppsLink,
  plainClick,
  useAppDirectory,
} from "./directory";
import { FirstFrame, inShell } from "./first-frame";
import { IconUnlock } from "./icon-unlock";
import { OpenInApp, SharePage } from "./page-actions";

const TourPicker = lazy(() => import("../tour/picker"));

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
            | "settings"
            | "profile"
            | "sharpening"];
      params?: never;
    }
  | {
      to: "/apps/gameday/team/$view";
      params: { view: "calendar" | "settings" };
    }
  | {
      to: "/apps/gameday/$gameId" | typeof playerPaths.game;
      params: { gameId: string };
    }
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
    appChooser?: "apps" | "server" | "tours";
    honeVisit?: string;
    headerMenu?: { label: string; owner: string };
  }
}

export { AppNav } from "../../packages/ui/src";

export function HeaderTeamLabel({ team }: { team: HeaderTeam }) {
  return (
    <span className="header-team" title={team.name}>
      <Crest team={clubCrest(team)} size={22} decorative />
      <span>{team.name}</span>
    </span>
  );
}

export function StaffServer({ servers }: { servers: readonly Server[] }) {
  const { guild, server } = useWorkspace();
  const current = server ?? servers.find((item) => item.id === guild);
  return current ? (
    <HeaderTeamLabel team={{ name: current.name, logo: current.icon }} />
  ) : null;
}

const appName = (app: Interface) =>
  app === "launcher" ? "Sharpen" : APP_NAMES[app];

export function AppMark({ app }: { app: Interface }) {
  return (
    <>
      <ProductIcon
        className="app-header-mark"
        app={app}
        width="28"
        height="28"
        alt=""
      />
      <strong>{appName(app)}</strong>
    </>
  );
}

/** The app's own picture, before anything of anybody may be shown. */
export function AppStart({
  app,
  children,
}: {
  app: Interface;
  children?: ReactNode;
}) {
  return (
    <main className="app-start" aria-label={appName(app)} aria-busy>
      <ProductIcon app={app} width="96" height="96" alt="" />
      {children}
    </main>
  );
}

/** Until the workspace is known, only the requested app is safe to show. */
export function AppPending({ app }: { app: AppId }) {
  useProductTheme(app);
  // The phone app is still removing what somebody else left: its start picture stays.
  const starting = useSyncExternalStore(
    siteClear.subscribe,
    siteClear.get,
    () => false,
  );
  if (starting) return <AppStart app={app} />;
  if (inShell(app)) return <FirstFrame name={appName(app)} />;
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
  chooseTours,
  toursOpen,
  dismiss,
}: {
  app: AppId;
  theme: ProductTheme;
  anchor: RefObject<HTMLElement | null>;
  serverOpen: boolean;
  chooseServer: () => void;
  chooseTours: () => void;
  toursOpen: boolean;
  dismiss: () => void;
}) {
  const { guild, server } = useWorkspace();
  const [selected, setSelected] = useState(guild);
  const tours = useTours();
  const router = useRouter();
  const tourTrigger = useRef<HTMLButtonElement>(null);
  const { clubs, list, error, pendingCount } = useAppDirectory(selected);
  const { setDifferentClub } = theme;
  useLayoutEffect(() => {
    setDifferentClub(selected !== guild);
    return () => setDifferentClub(false);
  }, [selected, guild, setDifferentClub]);
  const club = clubs.find(({ guildId }) => guildId === selected);
  const retry = useMembershipRefresh("apps", !!list && !club);
  const fallback =
    !list && !accessRefused(error) && server && selected === guild;
  const canSwitch = clubs.length > (club ? 1 : 0);
  const canTour =
    !!tours?.items.length &&
    selected === guild &&
    club?.rows.some((entry) => entry.app.id === app);
  useEffect(() => {
    // If the open server list is revoked, retire its history entry as well.
    if (
      ((serverOpen && !canSwitch) || (toursOpen && !canTour)) &&
      (error || list)
    )
      dismiss();
  }, [serverOpen, canSwitch, toursOpen, canTour, error, list, dismiss]);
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
          tours={
            canTour && (
              <Button
                ref={tourTrigger}
                className="tour-entry"
                variant="quiet"
                aria-haspopup="dialog"
                aria-expanded={toursOpen}
                onClick={chooseTours}
              >
                <Compass size={17} aria-hidden /> {TOUR_COPY.button}
              </Button>
            )
          }
          dismiss={dismiss}
        />
      )}
      <div className="choice-utilities">
        <MyAppsLink guild={selected} chooser />
        {club && <ClubProfileLink club={club} dismiss={dismiss} />}
        {!embedded && selected === guild && club && <OpenInApp />}
      </div>
      {toursOpen && canTour && tours && (
        <Suspense fallback={null}>
          <TourPicker
            app={app}
            anchor={tourTrigger}
            items={tours.items}
            close={dismiss}
            start={(tour) => {
              tours.start(tour);
              router.history.go(-2);
            }}
          />
        </Suspense>
      )}
    </ChoiceDialog>
  );
}

/** The chooser belongs to the page's own history entry, whichever button opens it. */
export function useAppChooser(app: AppId, theme: ProductTheme) {
  const { guild } = useWorkspace();
  const router = useRouter();
  const dismiss = useCallback(() => router.history.back(), [router]);
  const layer = useLocation({
    select: (location) => location.state.appChooser,
  });
  // Done dismisses both the picker and chooser. When both native dialogs
  // close together the browser can lose the return target of the inner one.
  const button = useRef<HTMLElement>(null);
  const hadChooser = useRef(false);
  useLayoutEffect(() => {
    if (
      !layer &&
      hadChooser.current &&
      document.activeElement === document.body
    )
      button.current?.focus({ preventScroll: true });
    hadChooser.current = !!layer;
  }, [layer]);
  // Leave the task URL and its filters untouched. Back dismisses one chooser at a time.
  const show = (next: "apps" | "server" | "tours") =>
    void router.navigate({
      to: ".",
      search: true,
      hash: true,
      // Switching from an open header menu transfers its history entry.
      // A server picker within the chooser still gets a separate Back step.
      replace: !!router.history.location.state.headerMenu,
      state: (state) => ({ ...state, headerMenu: undefined, appChooser: next }),
      resetScroll: false,
      hashScrollIntoView: false,
    });
  return {
    button,
    open: !!layer,
    show: () => show("apps"),
    dialog: layer && (
      <AppChooser
        key={guild}
        app={app}
        theme={theme}
        anchor={button}
        serverOpen={layer === "server"}
        chooseServer={() => show("server")}
        chooseTours={() => show("tours")}
        toursOpen={layer === "tours"}
        dismiss={dismiss}
      />
    ),
  };
}

/** Stride and Rally stay where they were installed. */
export const staysInApp = (app: AppId) =>
  (app === "player" || app === "gameday") && appWindow();

function AppSwitcher({
  app,
  theme,
  granted,
}: {
  app: AppId;
  theme: ProductTheme;
  granted: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { button, open, show, dialog } = useAppChooser(app, theme);
  const anchor = button as RefObject<HTMLAnchorElement | null>;
  if (staysInApp(app))
    return (
      <div className="app-switcher">
        <Link
          ref={anchor}
          className="app-wordmark"
          aria-label={appName(app)}
          to={app === "player" ? "/apps/player" : "/apps/gameday"}
          search={scopedSearch(
            search,
            guild,
            app === "gameday" ? { team: search.team } : {},
          )}
        >
          <AppMark app={app} />
        </Link>
        {!embedded && granted && <SharePage />}
        {!embedded && granted && theme.canChangeIcon && (
          <IconUnlock key={app} anchor={anchor} theme={theme} enabled={!open} />
        )}
      </div>
    );
  return (
    <div className="app-switcher">
      <Link
        ref={anchor}
        className="app-wordmark"
        aria-label={`${appName(app)}, ${SWITCH_APPS}`}
        title={SWITCH_APPS}
        aria-haspopup="dialog"
        aria-expanded={open}
        to="/apps"
        search={scopedSearch(search, guild, { from: "app" })}
        preload={false}
        onClick={(event) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          show();
        }}
      >
        <AppMark app={app} />
        <ChevronDown size={15} aria-hidden />
      </Link>
      {!embedded && appWindow() && <SharePage />}
      {dialog}
    </div>
  );
}

// Keep the theme preview owned by the header that resolved the active team.
export const SettingsTarget = createContext<{
  slot: HTMLFieldSetElement | null;
  attach: (node: HTMLFieldSetElement | null) => void;
} | null>(null);

export function AppSignOut({ row = false }: { row?: boolean }) {
  const { pending, signOut } = useSignOut();
  if (embedded) return null;
  return row ? (
    <ListRow
      name="Sign out"
      lead={<LogOut size={21} aria-hidden />}
      menu={false}
      open={<button type="button" disabled={pending} onClick={signOut} />}
    />
  ) : (
    <Button variant="quiet" disabled={pending} onClick={signOut}>
      Sign out
    </Button>
  );
}

export function GeneralTools({
  app,
  theme,
}: {
  app: AppId;
  theme: ProductTheme;
}) {
  const tours = useTours();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  const updater = nativeUpdateHref(app, window.location, navigator.userAgent);
  return (
    <>
      <ThemeButton theme={theme} settings />
      {!!tours?.items.length && (
        <>
          <Button
            ref={trigger}
            title={TOUR_COPY.button}
            aria-label={TOUR_COPY.button}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => show(true)}
          >
            <Compass size={18} aria-hidden />
            <span>{TOUR_COPY.button}</span>
          </Button>
          {open && (
            <Suspense fallback={null}>
              <TourPicker
                app={app}
                items={tours.items}
                anchor={trigger}
                close={() => show(false)}
                start={(tour) => {
                  show(false);
                  tours.start(tour);
                }}
              />
            </Suspense>
          )}
        </>
      )}
      {updater && (
        <a
          className="button button--secondary"
          href={updater}
          title="Check for updates"
          aria-label="Check for updates"
        >
          <RefreshCw size={18} aria-hidden />
          <span>Check for updates</span>
        </a>
      )}
    </>
  );
}

export function SettingsTools({ children }: { children?: ReactNode }) {
  const target = useContext(SettingsTarget);
  return (
    <fieldset
      className="settings-tools"
      aria-label="General"
      ref={target?.attach}
    >
      {children}
    </fieldset>
  );
}

export function AccountSettings({ app }: { app: "player" | "gameday" }) {
  const { guild, enabledModules } = useWorkspace();
  const current = useSearch({ strict: false });
  const search = scopedSearch(current, guild);
  if (embedded && !enabledModules.includes("team")) return null;
  return (
    <section className="trip-stack account-settings">
      <h2>Account</h2>
      <RowList
        className="preference-links"
        label="Account"
        cells={{ lead: true, last: true }}
      >
        {enabledModules.includes("team") && (
          <ListRow
            name={BLOCKED_PEOPLE}
            lead={<Ban size={21} aria-hidden />}
            open={
              app === "gameday" ? (
                <Link
                  to="/apps/gameday/team/$view"
                  params={{ view: "blocked" }}
                  search={{ ...search, team: current.team }}
                />
              ) : (
                <Link to={playerPaths.blocked} search={search} />
              )
            }
          />
        )}
        {!embedded && (
          <AccountActions rows>
            <AppSignOut row />
          </AccountActions>
        )}
      </RowList>
    </section>
  );
}

/** The theme follows the team of the page, as far as this person may see it. */
export function useAppTheme({
  app,
  themeTeams,
  themeTeamId,
  grants: read = false,
}: {
  app: AppId;
  /** Undefined until they are read. */
  themeTeams?: readonly TeamColor[];
  themeTeamId?: string | null;
  /** A staff app without a team of its own takes them from the grants. */
  grants?: boolean;
}) {
  const { guild } = useWorkspace();
  const staff = app === "dashboard" || app === "sharpening";
  const grants = useQuery({
    ...appsQuery(),
    enabled: staff && read,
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
  // Until the grants and the teams are read nobody knows whose page this is.
  const waiting = grants.isPending || (!staff && !themeTeams);
  const theme = useProductTheme(
    app,
    (grant && activeTeam(eligible, themeTeamId)) ??
      (waiting ? undefined : null),
  );
  // Once the page is someone's: the line needs the toasts to be there.
  useEffect(() => {
    if (!waiting) announceHoliday();
  }, [waiting]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute(
      "data-team-accent",
      theme.choice.startsWith("team") && !!theme.team,
    );
    return () => {
      root.removeAttribute("data-team-accent");
    };
  }, [theme.choice, theme.team]);
  return { theme, granted: !!grant, teams };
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
  app: AppId;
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
  const target = useContext(SettingsTarget);
  const chooser = useLocation({ select: ({ state }) => state.appChooser });
  const { theme, granted, teams } = useAppTheme({
    app,
    themeTeams,
    themeTeamId,
    grants: !selected && context === undefined,
  });
  const team = selected ?? (teams?.length === 1 ? teams[0] : undefined);
  const title = team?.name ?? (teams && teams.length > 1 ? "Home" : fallback);
  const Heading = utility ? "span" : "h1";
  return (
    <FrameHeader className={utility ? "utility" : undefined} data-tour-clear>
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
      <AppSwitcher app={app} theme={theme} granted={granted} />
      {target?.slot && !chooser && (
        <Portal container={target.slot}>
          <GeneralTools app={app} theme={theme} />
        </Portal>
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
                title === APP_NAMES[app] ? "sr-only" : "app-header-title"
              }
            >
              {title}
            </Heading>
          )}
        </>
      )}
      {children}
      {identity && (
        <AccountTheme.Provider value={theme}>
          <div className="app-identity">{identity}</div>
        </AccountTheme.Provider>
      )}
    </FrameHeader>
  );
}

export function AppSheetTitle({ app, title }: { app: AppId; title: string }) {
  return (
    <div className="app-sheet-title">
      <ProductIcon app={app} width="28" height="28" alt={APP_NAMES[app]} />
      <strong>{title}</strong>
    </div>
  );
}

const RinkBrowser = lazy(() => import("../rinks/browser"));

export function RinkLayer() {
  const venue = useSearch({ strict: false, select: (search) => search.venue });
  return venue ? (
    <Suspense fallback={null}>
      <RinkBrowser />
    </Suspense>
  ) : null;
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
  const [slot, attach] = useState<HTMLFieldSetElement | null>(null);
  return (
    <SettingsTarget.Provider value={{ slot, attach }}>
      <Frame
        id="main"
        data-app={app}
        label={label}
        skipTo={app === "launcher" ? null : "app-content"}
        header={
          header ??
          (app !== "launcher" && <AppHeader app={app} title={title} />)
        }
        dock={dock}
      >
        {children}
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
        {(app === "player" || app === "gameday") && <RinkLayer />}
      </Frame>
    </SettingsTarget.Provider>
  );
}
