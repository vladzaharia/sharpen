import { useQuery } from "@tanstack/react-query";
import {
  Link,
  type LinkComponentProps,
  useSearch,
} from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronLeft,
  CircleUserRound,
  LayoutGrid,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { MY_APPS, MY_PROFILE } from "../../src/copy";
import {
  APP_NAMES,
  type AppId,
  interfaceMarkPath,
} from "../../src/core/app-names";
import { Crest, JerseyDisc } from "../brand";
import { appHref, appsQuery, embedded, type Server } from "../client";
import { useOwnProfilePath } from "../own-profile";
import { Pending, Sheet } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { ServerChoice } from "./server-choice";

export type GameBack = {
  to: "/apps/gameday";
  search: Record<string, string | undefined>;
};
export type HeaderTeam = { name: string; logo?: string | null };
type Interface = AppId | "launcher";
type Destination = Pick<LinkComponentProps<"a">, "to" | "search">;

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
  return (
    <nav className="app-nav" aria-label={label} ref={observeBottomBar}>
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
      <Crest
        team={{ name: team.name, logoUrl: team.logo }}
        size={22}
        decorative
      />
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

function AppSwitcher({
  app,
  home,
  available,
  onSwitch,
}: {
  app: Interface;
  home?: Destination;
  available: boolean;
  onSwitch?: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const name = appName(app);
  const mark = <AppMark app={app} />;
  const label = home ? MY_APPS : `${name}, ${MY_APPS}`;
  const caret = <ChevronDown size={15} aria-hidden />;
  const appsLink = (
    <Link
      className={home ? "app-switch" : "app-wordmark"}
      aria-label={label}
      title={MY_APPS}
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
    >
      {!home && mark}
      {caret}
    </Link>
  );
  return (
    <div className="app-switcher">
      {home && (
        <Link
          className="utility-brand app-wordmark"
          aria-label={name}
          {...home}
        >
          {mark}
        </Link>
      )}
      {onSwitch ? (
        <button
          type="button"
          className={home ? "app-switch" : "app-wordmark"}
          aria-label={label}
          title={MY_APPS}
          aria-haspopup="dialog"
          onClick={onSwitch}
        >
          {!home && mark}
          {caret}
        </button>
      ) : available ? (
        appsLink
      ) : (
        !home && <span className="app-wordmark">{mark}</span>
      )}
    </div>
  );
}

export function AppHeader({
  app,
  title: fallback,
  team: selected,
  back,
  children,
  utility,
  home,
  onSwitch,
  nav,
  context,
  identity,
}: {
  app: Interface;
  title?: string;
  team?: HeaderTeam;
  back?: GameBack;
  children?: ReactNode;
  utility?: boolean;
  home?: Destination;
  onSwitch?: () => void;
  nav?: ReactNode;
  context?: ReactNode;
  identity?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const staff = app === "dashboard" || app === "sharpening";
  const { data } = useQuery({
    ...appsQuery(),
    enabled: staff && !selected && context === undefined,
  });
  const teams = staff
    ? data?.apps
        .find((item) => item.id === app)
        ?.servers?.find((server) => server.guildId === guild)?.teams
    : undefined;
  const team = selected ?? (teams?.length === 1 ? teams[0] : undefined);
  const title = team?.name ?? (teams && teams.length > 1 ? "Home" : fallback);
  const Heading = utility ? "span" : "h1";
  // Even a single app can have multiple servers and an account page.
  const switchable = app !== "launcher";
  return (
    <header
      className={utility ? "app-header utility" : "app-header"}
      data-tour-clear
    >
      {back && (
        <Link
          className="button button--quiet icon-button"
          aria-label="Back"
          title="Back"
          {...back}
        >
          <ChevronLeft size={20} aria-hidden />
        </Link>
      )}
      <AppSwitcher
        app={app}
        home={home}
        available={switchable}
        onSwitch={onSwitch}
      />
      {nav}
      {context !== undefined ? (
        context && <div className="app-context">{context}</div>
      ) : (
        <>
          {team && (
            <Crest
              team={{ name: team.name, logoUrl: team.logo }}
              size={22}
              decorative
            />
          )}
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
        src={interfaceMarkPath(app)}
        width="28"
        height="28"
        alt={APP_NAMES[app]}
      />
      <strong>{title}</strong>
    </div>
  );
}

function MyAppsLink() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
    >
      <LayoutGrid size={17} aria-hidden /> {MY_APPS}
    </Link>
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
          <MyAppsLink />
        </Sheet>
      )}
    </main>
  );
}
