import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { Check, IdCard, LayoutGrid } from "lucide-react";
import { type MouseEvent, type ReactNode, useCallback, useRef } from "react";
import { MY_APPS, MY_PROFILE } from "../../src/copy";
import { APP_NAMES, type AppId } from "../../src/core/app-names";
import { mobileBrowser } from "../../src/core/page-link";
import { type AppList, appHref, appsQuery, embedded } from "../client";
import { ownProfileDoor } from "../own-profile";
import { ProductIcon } from "../product-icon";
import { leave } from "../shell/history";
import { ExternalLink, scopedSearch, useActivityGuild } from "../workspace";
import { APP_PRELOAD } from "./registry";

type Entry = AppList["apps"][number];
type Grant = Entry["servers"][number];
export type Club = Pick<
  Grant,
  "guildId" | "name" | "icon" | "today" | "identity"
> & {
  rows: { app: Entry; server: Grant }[];
};

/** Any app can have today's activity. Only this club's player grant owns the sweater. */
function directory(apps: AppList["apps"]) {
  const clubs = new Map<string, Club>();
  for (const id of Object.keys(APP_NAMES) as AppId[]) {
    const app = apps.find((entry) => entry.id === id);
    if (!app) continue;
    for (const server of app.servers) {
      const { guildId, name, icon, identity } = server;
      const club: Club = clubs.get(guildId) ?? {
        guildId,
        name,
        icon,
        identity: id === "player" ? identity : undefined,
        today: false,
        rows: [],
      };
      club.today ||= server.today;
      club.rows.push({ app, server });
      clubs.set(guildId, club);
    }
  }
  return [...clubs.values()];
}

/** A frame stays in the server confirmed by Discord, even with a different URL or saved server. */
export function useAppDirectory(reserveFor?: string) {
  const apps = useQuery({
    ...appsQuery(),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const host = useActivityGuild();
  const offline = apps.isPaused || host.isPaused;
  const ready = !embedded || host.isSuccess;
  const list =
    ready && !offline && apps.isSuccess && apps.isFetchedAfterMount
      ? apps.data
      : undefined;
  const entries = list?.apps ?? [];
  const allowed = embedded
    ? entries.flatMap((app) => {
        const servers = app.servers.filter(
          (server) => server.guildId === host.data,
        );
        return servers.length ? [{ ...app, servers }] : [];
      })
    : entries;
  return {
    /** What a wait may draw of the list that was kept: colors, and stripes without a word. */
    outlines: list || embedded ? undefined : directory(apps.data?.apps ?? []),
    // Size the loading sheet only. Never render a cached name or grant.
    pendingCount:
      reserveFor && (!embedded || host.data === reserveFor)
        ? apps.data?.apps.filter(({ servers }) =>
            servers.some(({ guildId }) => guildId === reserveFor),
          ).length
        : undefined,
    list,
    allowed,
    clubs: directory(allowed),
    error:
      host.error ??
      apps.error ??
      (offline ? new Error("You’re offline.") : null),
  };
}

export function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

/** A jump replaces only the history entry of the menu it was in. Cross-host links bypass the router. */
export function replaceEntry(event: MouseEvent<HTMLAnchorElement>) {
  if (!plainClick(event) || event.currentTarget.origin === location.origin)
    return;
  // Keep the initiating tap for universal links and Android App Links.
  // Both web views reject automatic navigation away from their own app.
  if (
    document.documentElement.dataset.native ||
    mobileBrowser(navigator.userAgent)
  )
    return;
  event.preventDefault();
  leave(event.currentTarget.href, "replace");
}

export function MyAppsLink({
  guild,
  chooser = false,
}: {
  guild: string;
  chooser?: boolean;
}) {
  const search = useSearch({ strict: false });
  return (
    <Link
      className={chooser ? "choice-home" : "button button--quiet"}
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
      replace={chooser}
      onClick={chooser ? replaceEntry : undefined}
    >
      <LayoutGrid size={18} aria-hidden /> {MY_APPS}
    </Link>
  );
}

/** The picker can show a different club from the workspace behind it. */
export function ClubProfileLink({
  club,
  dismiss,
}: {
  club: Club;
  dismiss: () => void;
}) {
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const door = ownProfileDoor(
    club.rows.some(({ app }) => app.id === "player"),
    club.guildId,
    scopedSearch(search, club.guildId),
    pathname,
  );
  // Replace a changed destination between pointer down and up, but keep keyboard focus.
  const focused = useRef(false);
  const keepFocus = useCallback((node: HTMLAnchorElement | null) => {
    if (!node) return;
    if (focused.current) node.focus();
    return () => {
      focused.current = node === document.activeElement;
    };
  }, []);
  return (
    <Link
      key={`${club.guildId}:${door.to}`}
      ref={keepFocus}
      className="choice-profile"
      {...door}
      replace
      // A side on the same page keeps that page's history state, so the chooser is let go here.
      state={(state) => ({ ...state, appChooser: undefined })}
      onClick={(event) => {
        if (!plainClick(event)) return;
        if (event.currentTarget.href !== location.href)
          return replaceEntry(event);
        event.preventDefault();
        dismiss();
      }}
    >
      <IdCard size={19} aria-hidden />
      {MY_PROFILE}
    </Link>
  );
}

export function AppLinks({
  club,
  current,
  dismiss,
  tours,
  inFrame,
}: {
  club: Club;
  current?: AppId;
  /** An app that opens here inside Discord too: the one a person on this page came from. */
  inFrame?: AppId;
  tours?: ReactNode;
  dismiss: () => void;
}) {
  const search = scopedSearch(useSearch({ strict: false }), club.guildId);
  return (
    <nav aria-label="Available apps">
      <ul className="app-list">
        {club.rows.map(({ app }) => {
          const active = current === app.id;
          const preload = APP_PRELOAD[app.id];
          const content = (
            <>
              <ProductIcon app={app.id} width={34} height={34} alt="" />
              <strong className="display">{APP_NAMES[app.id]}</strong>
              {active && <Check size={20} aria-hidden />}
            </>
          );
          return (
            <li
              key={`${club.guildId}:${app.id}`}
              className={active && tours ? "tour-app-row" : undefined}
            >
              {active ? (
                <a
                  className="app-row"
                  href={location.href}
                  aria-current="page"
                  onClick={(event) => {
                    if (!plainClick(event)) return;
                    event.preventDefault();
                    dismiss();
                  }}
                >
                  {content}
                </a>
              ) : embedded &&
                app.embedded === "browser" &&
                app.id !== inFrame ? (
                <ExternalLink
                  className="app-row"
                  href={appHref(
                    `${app.route}?guild=${encodeURIComponent(club.guildId)}`,
                  )}
                  onOpen={dismiss}
                >
                  {content}
                </ExternalLink>
              ) : (
                <Link
                  className="app-row"
                  to={app.route}
                  search={search}
                  replace
                  onClick={replaceEntry}
                  onPointerEnter={() => void preload?.()}
                  onFocus={() => void preload?.()}
                >
                  {content}
                </Link>
              )}
              {active && tours}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
