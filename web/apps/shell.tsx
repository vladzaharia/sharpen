import { useQuery } from "@tanstack/react-query";
import { useLocation, useRouter } from "@tanstack/react-router";
import { Compass, LogOut, RefreshCw } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ListRow, RowList } from "../../packages/ui/src";
import { TOUR_COPY } from "../../src/copy";
import { APP_NAMES, type AppId } from "../../src/core/app-names";
import { nativeUpdateHref } from "../../src/core/native-client";
import { activeTeam, type TeamColor } from "../../src/core/theme";
import { DeleteAccount } from "../account-actions";
import { appsQuery, embedded } from "../client";
import { appWindow } from "../hosts";
import { ProductIcon } from "../product-icon";
import { accessRefused } from "../query-client";
import type { playerPaths } from "../routes";
import { ThemeButton } from "../shell/account/theme-button";
import { ServerChoice, ServerLabel } from "../shell/apps";
import { useLayer } from "../shell/layers";
import { announceHoliday, type ProductTheme, useProductTheme } from "../theme";
import { useTours } from "../tour/context";
import { Button, Empty, Failure, Pending } from "../ui";
import {
  MembershipActions,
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
  useAppDirectory,
} from "./directory";
import { FirstFrame } from "./first-frame";
import { OpenInApp } from "./page-actions";

const Guides = lazy(() => import("../tour/picker"));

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
      params: { view: "calendar" | "settings" | "season" | "players" };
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
    appChooser?: "apps" | "server";
    honeVisit?: string;
    headerMenu?: { label: string; owner: string };
  }
}

export { AppNav } from "../../packages/ui/src";

const appName = (app: Interface) =>
  app === "launcher" ? "Sharpen" : APP_NAMES[app];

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
  return <FirstFrame name={appName(app)} />;
}

const SWITCH_APPS = "Switch apps";

function AppChooser({
  at,
  app,
  theme,
  anchor,
  serverOpen,
  chooseServer,
  chooseTours,
  dismiss,
}: {
  at?: string;
  app?: AppId;
  theme: ProductTheme;
  anchor: RefObject<HTMLElement | null>;
  serverOpen: boolean;
  chooseServer: () => void;
  chooseTours: () => void;
  dismiss: () => void;
}) {
  const { guild: scoped, server } = useWorkspace();
  const guild = at ?? scoped;
  const [selected, setSelected] = useState(guild);
  const tours = useTours();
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
    !!app &&
    !!tours?.items.length &&
    selected === guild &&
    club?.rows.some((entry) => entry.app.id === app);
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
      {error || !list || !club ? (
        // Waiting, failed and gone stand as tall as the apps did, so nothing jumps.
        <div
          className={`choice-wait${error || list ? " choice-stopped" : ""}`}
          style={{ "--rows": pendingCount || 1 } as CSSProperties}
        >
          {error ? (
            <Failure
              error={error}
              action={<MembershipActions retry={retry} />}
            />
          ) : !list ? (
            <Pending />
          ) : (
            <Empty action={<MembershipActions retry={retry} />}>
              Server unavailable.
            </Empty>
          )}
        </div>
      ) : (
        <AppLinks
          club={club}
          current={selected === guild ? app : undefined}
          // My profile is reached from Front Office, and Discord has no other way back.
          inFrame={app ? undefined : "dashboard"}
          tours={
            canTour && (
              <Button
                className="tour-entry"
                variant="quiet"
                aria-haspopup="dialog"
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
    </ChoiceDialog>
  );
}

/** The chooser belongs to the page's own history entry, whichever button opens it. */
export function useAppChooser(
  /** None on a page of no app, as Home's are. */
  app: AppId | undefined,
  theme: ProductTheme,
  /** The server of a page that stands outside one, as Home's do. */
  at?: string,
) {
  const scoped = useWorkspace().guild;
  const guild = at ?? scoped;
  const router = useRouter();
  const dismiss = useCallback(() => router.history.back(), [router]);
  const layer = useLocation({
    select: (location) => location.state.appChooser,
  });
  const headerMenu = useLocation({
    select: (location) => !!location.state.headerMenu,
  });
  const guides = useLayer("guides");
  // The sheet opens once what it was chosen in is gone, so it stands on the page itself.
  const wanted = useRef(false);
  useEffect(() => {
    if (!wanted.current || layer || headerMenu) return;
    wanted.current = false;
    guides.show();
  });
  const openGuides = () => {
    wanted.current = true;
    router.history.back();
  };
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
  const show = (next: "apps" | "server") =>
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
    openGuides,
    /** The sheet itself, for a frame to stand where its tasks stand. */
    guides:
      guides.open && app ? (
        <Suspense fallback={null}>
          <Guides app={app} close={guides.close} />
        </Suspense>
      ) : null,
    show: () => show("apps"),
    dialog: layer && (
      <AppChooser
        key={guild}
        at={at}
        app={app}
        theme={theme}
        anchor={button}
        serverOpen={layer === "server"}
        chooseServer={() => show("server")}
        chooseTours={openGuides}
        dismiss={dismiss}
      />
    ),
  };
}

/** Stride and Rally stay where they were installed. */
export const staysInApp = (app: AppId) =>
  (app === "player" || app === "gameday") && appWindow();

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
      open={
        <button type="button" disabled={pending} onClick={() => signOut()} />
      }
    />
  ) : (
    <Button variant="quiet" disabled={pending} onClick={() => signOut()}>
      Sign out
    </Button>
  );
}

export function GeneralTools({
  app,
  theme,
  openGuides,
}: {
  app: AppId;
  theme: ProductTheme;
  openGuides?: () => void;
}) {
  const tours = useTours();
  const updater = nativeUpdateHref(app, window.location, navigator.userAgent);
  return (
    <>
      <ThemeButton theme={theme} settings />
      {!!tours?.items.length && openGuides && (
        <Button
          title={TOUR_COPY.button}
          aria-label={TOUR_COPY.button}
          aria-haspopup="dialog"
          onClick={openGuides}
        >
          <Compass size={18} aria-hidden />
          <span>{TOUR_COPY.button}</span>
        </Button>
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

/** Leaving the account. Blocked people and Report abuse stand in Settings. */
export function AccountSettings() {
  if (embedded) return null;
  return (
    <RowList
      className="account-settings"
      label="Account"
      cells={{ lead: true, last: true }}
    >
      <AppSignOut row />
      <DeleteAccount />
    </RowList>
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
  // A frame that names no team and has none to choose from has its answer: the app's own light.
  const none = themeTeamId === null && themeTeams?.length === 0;
  const waiting = !none && (grants.isPending || (!staff && !themeTeams));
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
