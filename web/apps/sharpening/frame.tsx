import { useQuery } from "@tanstack/react-query";
import {
  Outlet,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { CalendarClock, Send } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cycles, SESSION_POSTS } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess } from "../../../src/core/office";
import { Crest, clubCrest } from "../../brand";
import {
  appHref,
  appsQuery,
  embedded,
  type GrindCounts,
  get,
  rememberServer,
  workspaceKey,
} from "../../client";
import { grindPaths, isGrindPath, routePaths } from "../../routes";
import { WorkStyles } from "../../sharpening";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import { StaffAccount } from "../account-center";
import { AppFrame, OldPage } from "../frame";
import { SharpeningOff } from "./bench/off";
import benchStyles from "./bench.css?url";
import styles from "./grind.css?url";
import { pairJob } from "./jobs";
import pairStyles from "./pair.css?url";
import { grindPlaces } from "./places";
import receiptStyles from "./receipt.css?url";
import lifeStyles from "./ring-life.css?url";
import scanStyles from "./scan.css?url";
import { cutWords } from "./stock-parts";
import { GrindPlans } from "./work-tours";

/** What the bench says about its session, which the header names and changes. */
type Bench = {
  event?: string;
  name?: string;
  open: boolean;
  choose: () => void;
  /** The players still to sharpen, in order, once the session is read. */
  waiting?: string[];
  /** What the menu says beside tonight's session. */
  tonight?: string;
  /** Sessions that have not started. */
  ahead?: number;
};
const Tell = createContext<(bench: Bench | undefined) => void>(() => {});

export function useBench({
  event,
  name,
  open,
  choose,
  waiting,
  tonight,
  ahead,
}: Bench) {
  const tell = useContext(Tell);
  const latest = useRef(choose);
  useLayoutEffect(() => {
    latest.current = choose;
  });
  // A new list with the same players is not news.
  const list = waiting?.join(",");
  useLayoutEffect(() => {
    tell({
      event,
      name,
      open,
      choose: () => latest.current(),
      waiting: list?.split(",").filter(Boolean),
      tonight,
      ahead,
    });
    return () => tell(undefined);
  }, [event, name, open, list, tonight, ahead, tell]);
}

/** Everything of Grind stands in this one frame, which stays from page to page. */
export function GrindFrame() {
  const scope = useWorkspace();
  const { guild, server, servers = [] } = scope;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const [bench, setBench] = useState<Bench>();
  // What the bench last read stays on the other pages of the same server: leaving it finishes nothing.
  const [read, setRead] = useState<
    Pick<Bench, "waiting" | "tonight" | "ahead"> & { guild: string }
  >();
  const tell = useCallback(
    (next: Bench | undefined) => {
      setBench(next);
      if (!next) return;
      const { waiting, tonight, ahead } = next;
      setRead((last) => ({
        ...(last?.guild === guild ? last : {}),
        guild,
        ...(waiting && { waiting, tonight }),
        ...(ahead !== undefined && { ahead }),
      }));
    },
    [guild],
  );
  const counted = read?.guild === guild ? read : undefined;
  const jobs = useMemo(
    () =>
      counted?.waiting?.map((player, rank) => ({
        id: pairJob(player),
        place: "bench",
        rank,
      })),
    [counted?.waiting],
  );
  // A label opened from its code stays with its server.
  const direct = pathname.startsWith("/s/");
  const apps = useQuery(appsQuery());
  const identity = apps.data?.apps
    .find((app) => app.id === "player")
    ?.servers.find((item) => item.guildId === guild)?.identity;

  // Discord's own parameters stay with every link inside its window.
  const kept = JSON.stringify(scopedSearch(search, guild));
  const { entries, bar } = useMemo(
    () =>
      grindPlaces(
        (path, values = {}) =>
          path +
          router.options.stringifySearch({ ...JSON.parse(kept), ...values }),
        bench?.event,
      ),
    [kept, router, bench?.event],
  );
  const on = moduleOn(scope, "sharpening");
  // One small read for what no page at hand says. Every save of the server reads it again.
  const { data: menu } = useQuery({
    queryKey: [...workspaceKey(guild), "grind-menu"],
    queryFn: ({ signal }) =>
      get<GrindCounts>("/api/sharpening-counts", { guild, signal }),
    enabled: on && !direct,
    retry: false,
  });
  // What the bench has read is newer than the count, so it speaks first.
  const ahead = counted?.ahead ?? menu?.ahead;
  const facts: Record<string, string | undefined> = {
    "sharpening Tonight’s session":
      counted?.tonight ??
      (menu?.toGo == null
        ? undefined
        : menu.toGo
          ? `${menu.toGo} to go`
          : "All done"),
    "sharpening Hollow requests": menu?.requests
      ? String(menu.requests)
      : undefined,
    "sharpening Rings": menu?.ring
      ? `${cutWords(menu.ring.id)}, ${cycles(menu.ring.left)}`
      : undefined,
    "sharpening Sessions": ahead ? `${ahead} ahead` : undefined,
  };
  const switchingTo =
    pathname === grindPaths.schedule || pathname === grindPaths.import
      ? grindPaths.sessions
      : isGrindPath(pathname)
        ? pathname
        : routePaths.scan;
  const where = bench?.name
    ? {
        name: bench.name,
        sign: <CalendarClock aria-hidden />,
        menu: { open: bench.open, onPress: bench.choose },
      }
    : server && !direct
      ? {
          name: server.name,
          sign: (
            <Crest
              team={clubCrest({ name: server.name, logo: server.icon })}
              size={28}
              decorative
            />
          ),
        }
      : undefined;
  return (
    <AppFrame
      app="sharpening"
      level={undefined}
      entries={
        on
          ? entries.map((entry) =>
              facts[entry.id]
                ? {
                    ...entry,
                    fact: {
                      text: facts[entry.id] as string,
                      // Somebody waits for an answer.
                      ...(entry.id === "sharpening Hollow requests" && {
                        tone: "warn" as const,
                      }),
                    },
                  }
                : entry,
            )
          : []
      }
      jobs={jobs}
      bar={bar}
      teams={NO_CRESTS}
      viewer={{ name: identity?.name, number: identity?.number }}
      where={where}
      themeTeams={[]}
      account={
        <StaffAccount
          servers={direct ? [] : servers}
          onSelect={(id) => {
            rememberServer(id);
            void navigate({
              to: switchingTo,
              replace: true,
              search: scopedSearch(search, id),
            });
          }}
        >
          {!embedded && officeAccess(scope).sharpening && (
            <a
              className="account-action"
              href={appHref(
                `/settings/sharpening?${new URLSearchParams({ guild, part: "posts" })}`,
              )}
            >
              <Send size={20} aria-hidden />
              {SESSION_POSTS}
            </a>
          )}
        </StaffAccount>
      }
    >
      <WorkStyles />
      <link rel="stylesheet" href={styles} precedence="grind" />
      <Styles href={benchStyles} />
      <Styles href={pairStyles} />
      <Styles href={receiptStyles} />
      <Styles href={lifeStyles} />
      <Styles href={scanStyles} />
      {direct ? (
        <GrindPlans />
      ) : (
        pathname !== routePaths.scan &&
        pathname !== grindPaths.walkIn &&
        !(pathname === grindPaths.history && search.event) && (
          <GrindPlans pair={{ steps: ["grind-scan"], offer: false }} />
        )
      )}
      <Tell.Provider value={tell}>
        {on ? <Outlet /> : <SharpeningOff />}
      </Tell.Provider>
    </AppFrame>
  );
}

const NO_CRESTS = new Map<string, never>();

/** A page of Grind from before the redesign. It keeps its own heading and the actions beside it. */
export function GrindPage({
  children,
  wide,
}: {
  children: ReactNode;
  wide?: boolean;
}) {
  // The page is named as its place is, and keeps the name while the next one loads.
  const pathname = useLocation({ select: (location) => location.pathname });
  const [title] = useState(
    () =>
      grindPlaces((path) => path).entries.find((entry) => entry.to === pathname)
        ?.name ??
      (pathname === grindPaths.schedule
        ? "New session"
        : pathname === grindPaths.import
          ? "Import schedule"
          : "Skate label"),
  );
  return (
    <OldPage
      title={title}
      kind="own"
      className={wide ? "app-content grind-tools" : "app-content grind-start"}
    >
      {children}
    </OldPage>
  );
}
