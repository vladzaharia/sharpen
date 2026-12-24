import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  BookOpen,
  FileText,
  LockKeyhole,
  RefreshCw,
  Smile,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { media } from "../../../packages/ui/src/tokens";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess } from "../../../src/core/office";
import { publicUrl } from "../../../src/hosts";
import { Crest, clubCrest } from "../../brand";
import {
  appHref,
  appsQuery,
  embedded,
  type ProfileContext,
  profileAccessKey,
  profileQuery,
  rememberServer,
  type Server,
  workspaceKey,
} from "../../client";
import {
  dashboardOpens,
  hasDashboardShell,
  isCurrent,
  teamScoped,
} from "../../navigation";
import { ownProfilePath } from "../../own-profile";
import type { Search } from "../../router";
import { DoorFace, door, ProfileDoor } from "../../shell/account/doors";
import { OfficeAccount } from "../../shell/account/office";
import { useEverything } from "../../shell/everything";
import { PageHeading, toast } from "../../ui";
import {
  ExternalLink,
  scopedSearch,
  switchedPage,
  useTeamOverview,
  useWorkspace,
} from "../../workspace";
import { AppFrame, OldPage } from "../frame";
import styles from "./frame.css?url";
import { jobCount } from "./jobs";
import { officeHere, officePlaces } from "./places";
import { useSuspended } from "./suspended-data";
import { failedSyncs } from "./sync-words";
import { MENU_READ, useOfficeJobs } from "./use-jobs";

const NO_CRESTS = new Map<string, never>();
const beside = () => matchMedia(media.side);
const onTurn = (turned: () => void) => {
  const list = beside();
  list.addEventListener("change", turned);
  return () => list.removeEventListener("change", turned);
};

/** The list of places is in view: always on a wide screen, once the page stands. */
function useListSeen() {
  const { open } = useEverything();
  const wide = useSyncExternalStore(onTurn, () => beside().matches);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return open || (wide && settled);
}

/** Reads everything the office shows of this server again. The frame holds it, so it ends
 * even when the card that started it is closed. */
function useRefresh(viewer: ProfileContext) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function refresh() {
    setRefreshing(true);
    try {
      const current = await queryClient.fetchQuery({
        ...profileQuery(guild),
        staleTime: 0,
      });
      // Another person or other rights: the page is drawn anew without this.
      if (
        !active.current ||
        profileAccessKey(current) !== profileAccessKey(viewer)
      )
        return;
      await queryClient.invalidateQueries(
        {
          queryKey: workspaceKey(guild),
          predicate: ({ queryKey }) =>
            queryKey[2] !== "profile" || queryKey[3] !== "self",
        },
        { throwOnError: true },
      );
      if (active.current) toast("Updated.");
    } catch {
      // Each page says for itself what it could not read.
    } finally {
      if (active.current) setRefreshing(false);
    }
  }
  return { refreshing, refresh };
}

function ResourceDoors({ refreshing, refresh }: ReturnType<typeof useRefresh>) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const params = new URLSearchParams(
    Object.entries(scopedSearch(search, guild)).filter(
      (entry): entry is [string, string] => !!entry[1],
    ),
  );
  return (
    <>
      <button
        type="button"
        className={door}
        disabled={refreshing}
        onClick={() => void refresh()}
      >
        <DoorFace sign={<RefreshCw />} name="Refresh" />
      </button>
      {/* The gallery leads back here, so it opens in place, in Discord too. */}
      <a
        className={door}
        href={publicUrl(`/emojis?${params}`, location.origin)}
      >
        <DoorFace sign={<Smile />} name="Emojis" />
      </a>
      <ExternalLink className={door} href={appHref("/docs/admin")}>
        <DoorFace sign={<BookOpen />} name="Guides" />
      </ExternalLink>
      <ExternalLink className={door} href={appHref("/terms")}>
        <DoorFace sign={<FileText />} name="Terms" />
      </ExternalLink>
      <ExternalLink className={door} href={appHref("/privacy")}>
        <DoorFace sign={<LockKeyhole />} name="Privacy" />
      </ExternalLink>
    </>
  );
}

/** The office in the shell. It stays while its pages change. */
export function OfficeFrame({
  servers,
  viewer,
  children,
}: {
  servers: Server[];
  viewer: ProfileContext;
  children: ReactNode;
}) {
  const scope = useWorkspace();
  const { guild, server } = scope;
  const staff = hasDashboardShell(scope);
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const search = useSearch({ strict: false }) as Search;
  const apps = useQuery(appsQuery());
  const identity = apps.data?.apps
    .find((app) => app.id === "player")
    ?.servers.find((item) => item.guildId === guild)?.identity;
  const seen = useListSeen();
  const refresh = useRefresh(viewer);
  // What is shown while the next page loads is still the last one. Read from the matches the
  // outlet draws: a later read would put the page in or out of its frame after it has mounted,
  // and start it again.
  const shownPath = useRouterState({
    select: ({ location, matches }) =>
      matches.at(-1)?.pathname ?? location.pathname,
  });
  const shownSearch = useRouterState({
    select: ({ location, matches }) =>
      (matches.at(-1) ?? location).search as Search,
  });
  const managesTeams = officeAccess(scope).teams;
  const overview = useTeamOverview(
    guild,
    managesTeams &&
      (seen || pathname.startsWith("/league") || teamScoped(pathname)),
    MENU_READ,
  );
  // The counts are read only for a menu somebody opens.
  const suspended = useSuspended(
    guild,
    managesTeams && seen && moduleOn(scope, "team"),
    MENU_READ,
  ).data?.length;
  const { jobs, counting, home, history } = useOfficeJobs(seen, MENU_READ);
  const toFix = counting ? 0 : jobCount(jobs);
  const toDecide = home.data?.server?.teams?.held;
  const { failed, leagueFailed } = failedSyncs(history.data ?? []);
  const facts = useMemo(
    () =>
      overview.isSuccess
        ? { ...overview.data, suspended, toDecide, failed, leagueFailed }
        : undefined,
    [
      overview.isSuccess,
      overview.data,
      suspended,
      toDecide,
      failed,
      leagueFailed,
    ],
  );

  // Discord's own parameters stay with every link inside its window.
  const kept = JSON.stringify(scopedSearch(search, guild));
  // Labels opened from a profile are that person's.
  const labelsFor = search.id || viewer.profile.discord_id;
  const { entries, bar } = useMemo(
    () =>
      officePlaces(
        scope,
        (path, values = {}) =>
          path +
          router.options.stringifySearch({
            ...JSON.parse(kept),
            ...(path === "/labels" && pathname === "/profile"
              ? { id: labelsFor }
              : {}),
            ...values,
          }),
        facts,
        toFix,
        embedded,
      ),
    [scope, router, kept, labelsFor, pathname, facts, toFix],
  );
  const crests = useMemo(
    () =>
      facts
        ? new Map(
            facts.teams.map((team) => [
              team.id,
              { name: team.name, logoUrl: team.logo, colour: team.color },
            ]),
          )
        : NO_CRESTS,
    [facts],
  );

  const choices = teamScoped(pathname) && facts ? facts.teams : [];
  const all = { id: "all", name: "All teams" };
  const list = [
    all,
    ...choices,
    ...(pathname === "/players" ? [{ id: "none", name: "No team" }] : []),
  ];
  const pages = staff ? entries : [];
  const here = officeHere(scope, facts, pages, shownPath, shownSearch);
  // The office's front stays its front for a person it refuses: no Back there.
  const front =
    !staff && pathname === "/dashboard" ? { ...bar, next: pathname } : bar;
  return (
    <div
      className={
        staff ? "office office-frame" : "office office-frame office-member"
      }
      // Hidden only with nowhere to go: away from a sole place, the places lead back.
      // Setup stands its own way through where the menu is.
      data-setup={shownPath === "/setup" || undefined}
      data-alone={
        !pages.length ||
        (pages.length === 1 && pages[0]?.id === here.mark) ||
        undefined
      }
    >
      <link rel="stylesheet" href={styles} precedence="office" />
      <AppFrame
        // A person without a place in the office comes from Stride, and its mark leads back there.
        app={staff || pathname === "/dashboard" ? "dashboard" : "player"}
        level={undefined}
        entries={pages}
        marked={here.mark}
        bar={front}
        teams={crests}
        viewer={{ name: identity?.name, number: identity?.number }}
        where={
          server && {
            name: server.name,
            sign: (
              <Crest
                team={clubCrest({ name: server.name, logo: server.icon })}
                size={28}
                decorative
              />
            ),
          }
        }
        themeTeams={[]}
        account={
          <OfficeAccount
            servers={servers}
            onSelect={(id) => {
              rememberServer(id);
              void navigate({
                to: switchedPage(pathname, search),
                replace: true,
                search: scopedSearch(search, id),
              });
            }}
            profile={staff ? ownProfilePath(viewer.player) : undefined}
            shown={
              choices.length > 1
                ? {
                    page: pathname === "/players" ? "Players" : "Games",
                    current:
                      list.find((item) => item.id === search.team) ?? all,
                    choices: list,
                    select: (value) =>
                      void navigate({
                        to: pathname,
                        search: {
                          ...search,
                          team: value === "all" ? undefined : value,
                          page: undefined,
                        },
                        replace: true,
                        resetScroll: false,
                        // The card this is chosen in stays open.
                        state: true,
                      }),
                  }
                : undefined
            }
          >
            {staff ? (
              <ResourceDoors {...refresh} />
            ) : (
              embedded && <ProfileDoor />
            )}
          </OfficeAccount>
        }
      >
        <OfficePage
          {...here}
          path={shownPath}
          place={`${shownPath} ${shownSearch.id ?? ""}`}
          own={
            // A refusal brings no band of its own: it stands in the old page's.
            (isCurrent("/dashboard", shownPath) &&
              dashboardOpens(shownPath, scope)) ||
            shownPath === "/rules" ||
            shownPath === "/league" ||
            shownPath.startsWith("/league/seasons/") ||
            shownPath === "/sync-history" ||
            shownPath === "/setup" ||
            // Reports brings its own head; off, the gate stands in the old page.
            (shownPath === "/sessions" &&
              shownSearch.view === "reports" &&
              moduleOn(scope, "sharpening")) ||
            shownPath === "/players" ||
            shownPath === "/games" ||
            shownPath.startsWith("/games/") ||
            shownPath === "/profiles" ||
            shownPath === "/suspensions" ||
            shownPath === "/teams" ||
            shownPath.startsWith("/teams/") ||
            shownPath === "/settings" ||
            shownPath.startsWith("/settings/")
          }
          listed={pages.length > 0}
        >
          {children}
        </OfficePage>
      </AppFrame>
    </div>
  );
}

/** For a person the office is not for. */
export function OfficeRefused() {
  const search = useSearch({ strict: false }) as Search;
  const { guild } = useWorkspace();
  return (
    <>
      <PageHeading title="Front Office" />
      <div className="office-frame__none">
        <span>Staff access required</span>
        <Link
          className="button button--secondary"
          to="/apps"
          search={scopedSearch(search, guild)}
        >
          My apps
        </Link>
      </div>
    </>
  );
}

/** A page of the office from before the redesign. It keeps its own heading, margins and actions. */
function OfficePage({
  name,
  named,
  path,
  place,
  own,
  listed,
  children,
}: {
  name: string;
  named: boolean;
  path: string;
  place: string;
  /** The page is built from the shell's parts and brings its own band. */
  own: boolean;
  listed: boolean;
  children: ReactNode;
}) {
  const scope = useWorkspace();
  const wide =
    listed && path.startsWith("/events/") && moduleOn(scope, "sharpening");
  if (own) return children;
  return (
    <OldPage
      title={name}
      named={named}
      place={place}
      kind="own"
      className={wide ? "office-wide" : "app-content"}
    >
      {children}
    </OldPage>
  );
}
