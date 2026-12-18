import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronLeft,
  CircleUserRound,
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
} from "react";
import {
  Frame,
  FrameHeader,
  ListRow,
  Menu,
  MenuItem,
  Portal,
  RowList,
} from "../../packages/ui/src";
import { MY_PROFILE, TOUR_COPY } from "../../src/copy";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../../src/core/app-names";
import { nativeUpdateHref } from "../../src/core/native-client";
import { activeTeamColor, type TeamColor } from "../../src/core/theme";
import { AccountActions } from "../account-actions";
import { Crest, clubCrest, JerseyDisc } from "../brand";
import { appsQuery, embedded, type Server } from "../client";
import { accountHref, appWindow } from "../hosts";
import { useOwnProfilePath } from "../own-profile";
import { accessLost } from "../query-client";
import type { playerPaths } from "../routes";
import { type ProductTheme, useProductTheme } from "../theme";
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
import {
  AppLinks,
  ClubProfileLink,
  MyAppsLink,
  plainClick,
  useAppDirectory,
} from "./directory";
import { BlockedPeopleRow } from "./people-blocks";
import { ServerChoice, ServerLabel } from "./server-choice";
import { ThemeButton } from "./theme-picker";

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
    appChooser?: "apps" | "server" | "tours";
    headerMenu?: { label: string; owner: string };
  }
}

export { AppNav, FramePage as AppPage } from "../../packages/ui/src";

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
  local = false,
}: {
  local?: boolean;
  number?: string | null;
  profile: ReturnType<typeof useOwnProfilePath>;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const destination = local || embedded ? MY_PROFILE : "Account";
  const identity = (
    <>
      <span className="sr-only">{destination}</span>
      <HeaderIdentity number={number} />
    </>
  );
  return local || embedded ? (
    <Link
      title={destination}
      to={profile}
      activeProps={{ "aria-current": "page" }}
      search={scopedSearch(search, guild)}
    >
      {identity}
    </Link>
  ) : (
    <a title={destination} href={accountHref(guild)}>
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
  chooseTours,
  toursOpen,
  dismiss,
}: {
  app: AppId;
  theme: ProductTheme;
  anchor: RefObject<HTMLAnchorElement | null>;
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
  const fallback = !list && !accessLost(error) && server && selected === guild;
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
  if ((app === "player" || app === "gameday") && appWindow())
    return (
      <div className="app-switcher">
        <Link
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
          chooseTours={() => show("tours")}
          toursOpen={layer === "tours"}
          dismiss={dismiss}
        />
      )}
    </div>
  );
}

// Keep the theme preview owned by the header that resolved the active team.
const SettingsTarget = createContext<{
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

function GeneralTools({ app, theme }: { app: AppId; theme: ProductTheme }) {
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

export function focusSettingsSection(heading: HTMLHeadingElement) {
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "start", behavior: "instant" });
}

export function SettingsHeading() {
  const target = useContext(SettingsTarget);
  const header = useRef<HTMLElement>(null);
  const [sections, setSections] = useState<HTMLHeadingElement[]>([]);
  return (
    <header className="settings-heading" ref={header}>
      <h1 aria-label="Settings">
        <Menu
          label="Settings sections"
          align="start"
          open={sections.length > 0}
          onOpenChange={(open) => {
            // Use the actual headings so permission and device checks stay in one place.
            const content = header.current?.parentElement;
            setSections(
              open && content
                ? Array.from(
                    content.querySelectorAll<HTMLHeadingElement>(
                      ".app-preferences h2",
                    ),
                  )
                : [],
            );
          }}
          trigger={
            <button
              className="button button--quiet settings-jump"
              type="button"
              aria-label="Settings sections"
              title="Jump to section"
            >
              Settings
              <ChevronDown size={18} aria-hidden />
            </button>
          }
        >
          {sections.map((heading) => (
            <MenuItem
              key={heading.textContent}
              onClick={() => {
                // Let the menu finish restoring its trigger before moving focus.
                requestAnimationFrame(() => {
                  if (heading.isConnected) focusSettingsSection(heading);
                });
              }}
            >
              {heading.textContent}
            </MenuItem>
          ))}
        </Menu>
      </h1>
      <fieldset
        className="settings-tools"
        aria-label="General"
        ref={target?.attach}
      />
    </header>
  );
}

export function AccountSettings() {
  const { guild, enabledModules } = useWorkspace();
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
          <BlockedPeopleRow key={guild} guild={guild} />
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
  const { guild } = useWorkspace();
  const target = useContext(SettingsTarget);
  const chooser = useLocation({ select: ({ state }) => state.appChooser });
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
      <AppSwitcher app={app} theme={theme} />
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
      {identity && <div className="app-identity">{identity}</div>}
    </FrameHeader>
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
      </Frame>
    </SettingsTarget.Provider>
  );
}
