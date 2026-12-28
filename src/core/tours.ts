/**
 * Guided tours as data, shared by the Worker and the web app (settings design 7). No Worker
 * imports here. Server and module tours name the ranks they serve. Each step names
 * the page it lives on and points at a `data-tour` anchor in that page's source, which
 * `scripts/check-tours.mjs` checks.
 */
import { HOLLOW_REQUESTS, TOUR_STEP_COPY } from "../copy";
import { MODULE_IDS, type ModuleId } from "./module-registry";

import { GRIND_PAGES, GRIND_TOURS } from "./tours/grind";
import { OFFICE_PAGES, OFFICE_TOURS } from "./tours/office";
import { RALLY_PAGES, RALLY_TOURS } from "./tours/rally";
import { STRIDE_PAGES, STRIDE_TOURS } from "./tours/stride";

export const TOUR_MODULES = MODULE_IDS;
export type TourModule = ModuleId;

/** The ranks a tour is written for. A person sees a tour when they hold any of its ranks. */
export const TOUR_RANKS = [
  "administrator",
  "manager",
  "sharpener",
  "captain",
  "alternate",
  "scheduler",
  "member",
] as const;
export type TourRank = (typeof TOUR_RANKS)[number];

/**
 * The pages a tour step may live on, as router paths, and the web files (under `web/`) whose JSX
 * draws each one. The check looks for a step's anchor in its page's files and in `TOUR_SHELL`.
 * A `$param` segment matches any one segment; the engine cannot open such a page itself, so a
 * person reaches it through a do step.
 */
export const TOUR_PAGES = {
  ...OFFICE_PAGES,
  ...RALLY_PAGES,
  ...GRIND_PAGES,
  ...STRIDE_PAGES,
} as const satisfies Record<string, readonly string[]>;
export type TourPage = keyof typeof TOUR_PAGES;
/** Drawn on every page: the navigation and the page frame. */
export const TOUR_SHELL = ["workspace.tsx"] as const;

/** Whether a router path names a page the engine can open itself. */
export const fixedPage = (page: string) => !page.includes("$");
/** Whether the location's pathname is that page. */
export function onPage(page: string, pathname: string) {
  const want = page.split("/");
  const have = pathname.replace(/\/+$/, "").split("/");
  if (pathname === "/") return page === "/";
  return (
    want.length === have.length &&
    want.every((part, i) => part.startsWith("$") || part === have[i])
  );
}

export type TourStep = {
  /** The page the anchor lives on. */
  route: TourPage;
  /** Explicit view on a fixed page. Never a player, game or team identifier. */
  search?: Readonly<Record<string, string>>;
  /** The `data-tour` value of the element the step points at. */
  anchor: string;
  /** Used where the anchor is hidden (a sidebar link), and first at phone widths. */
  narrowAnchor?: string;
  /** A responsive pane can switch between inline and dialog without changing the task. */
  within?: "dialog" | "pane";
  /** `point` shows the anchor; `do` waits for the person to use it. */
  kind: "point" | "do";
  /** What a do step's button says, a verb. Never read from the page, where the step may point at
   * a whole line and its facts. Without one it says "Open". */
  act?: string;
  /** Up to `TITLE_WORDS` words. */
  title: string;
  /** Up to `BODY_WORDS` words. */
  body?: string;
};

export type TourDescriptor = {
  id: string;
  /** Server settings remain available to administrators with all modules off. */
  module: TourModule | "server";
  /** The app the tour runs in, when it is not the dashboard. Its pages are that app's own. */
  surface?: "gameday" | "player" | "sharpening";
  /** A personal game guide requires a visible game and keeps progress by team. */
  gameTeam?: true;
  /** Continue to offer the original module overviews for replay. */
  overview?: boolean;
  /** What the offer calls the tour, when the module's name is not it. */
  label?: string;
  /** Other modules the tour also needs on (a tour about Offers needs both). */
  requires?: readonly TourModule[];
  ranks: readonly TourRank[];
  /** Raising it offers the tour again to everyone who saw an earlier version. */
  version: number;
  /** The page the tour is offered on: the first step's page. */
  where: TourPage;
  steps: readonly TourStep[];
};

/** Copy limits for step text (design 7.3). */
export const TITLE_WORDS = 4;
export const BODY_WORDS = 10;
/** Words that keep their capital inside a sentence. */
const PROPER = new Set([
  "Discord",
  "Sharpen",
  "Captain",
  "Captains",
  "Alternate",
  "Alternates",
  "Hone",
  "MVP",
  "I",
]);

/**
 * Task tours take priority over the original cross-page overviews. IDs and step order
 * on those overviews stay stable for returning members.
 */
export const TOURS: readonly TourDescriptor[] = [
  ...STRIDE_TOURS,
  ...RALLY_TOURS,
  ...GRIND_TOURS,
  ...OFFICE_TOURS,
  {
    id: "teams-manage",
    overview: true,
    label: "Manage teams",
    module: "team",
    ranks: ["administrator", "manager"],
    version: 1,
    where: "/teams",
    steps: [
      {
        route: "/teams",
        anchor: "teams-add",
        kind: "point",
        ...TOUR_STEP_COPY.teamsAdd,
      },
      {
        route: "/teams",
        anchor: "teams-setup",
        kind: "point",
        ...TOUR_STEP_COPY.teamsSetup,
      },
      {
        route: "/games",
        anchor: "games-add",
        kind: "point",
        ...TOUR_STEP_COPY.gamesAdd,
      },
      {
        route: "/people",
        anchor: "players-filters",
        kind: "point",
        ...TOUR_STEP_COPY.playersFilters,
      },
      {
        route: "/league",
        anchor: "league-update",
        kind: "point",
        ...TOUR_STEP_COPY.leagueUpdate,
      },
      {
        route: "/settings",
        anchor: "settings-teams",
        kind: "point",
        ...TOUR_STEP_COPY.settingsTeams,
      },
    ],
  },
  {
    id: "gameday-captain",
    overview: true,
    label: "Run a game",
    module: "team",
    surface: "gameday",
    ranks: ["captain", "alternate", "manager"],
    version: 1,
    where: "/apps/gameday",
    steps: [
      {
        route: "/apps/gameday",
        anchor: "gd-who",
        kind: "point",
        ...TOUR_STEP_COPY.gamedayWho,
      },
      {
        route: "/apps/gameday",
        anchor: "gd-step-lineup",
        kind: "do",
        act: "Open",
        ...TOUR_STEP_COPY.gamedayLineup,
      },
      {
        route: "/apps/gameday/$gameId",
        anchor: "gd-step-roll",
        kind: "do",
        act: "Open",
        ...TOUR_STEP_COPY.gamedayRoll,
      },
      {
        route: "/apps/gameday/$gameId",
        anchor: "gd-player",
        kind: "point",
        ...TOUR_STEP_COPY.gamedayPlayer,
      },
      {
        route: "/apps/gameday/$gameId",
        anchor: "gd-alerts",
        kind: "point",
        ...TOUR_STEP_COPY.gamedayAlerts,
      },
      {
        route: "/apps/gameday/$gameId",
        anchor: "gd-step-after",
        kind: "do",
        act: "Open",
        ...TOUR_STEP_COPY.gamedayWrap,
      },
      {
        route: "/apps/gameday/$gameId",
        anchor: "gd-score-fields",
        kind: "point",
        ...TOUR_STEP_COPY.gamedayResult,
      },
    ],
  },
  {
    id: "sharpening-manage",
    overview: true,
    label: "Manage sharpening",
    module: "sharpening",
    ranks: ["administrator", "sharpener"],
    version: 1,
    where: "/sessions",
    steps: [
      {
        route: "/sessions",
        anchor: "sessions-schedule",
        kind: "point",
        ...TOUR_STEP_COPY.sessionsSchedule,
      },
      {
        route: "/sessions",
        anchor: "session-first",
        kind: "point",
        ...TOUR_STEP_COPY.sessionFirst,
      },
      {
        route: "/hollows",
        anchor: "hollows-ring",
        kind: "point",
        ...TOUR_STEP_COPY.hollowsRing,
      },
      {
        route: "/hollows",
        anchor: "hollows-availability",
        kind: "point",
        ...TOUR_STEP_COPY.hollowsAvailability,
      },
      {
        route: "/hollows",
        anchor: "hollows-record",
        kind: "point",
        ...TOUR_STEP_COPY.hollowsRecord,
      },
      {
        route: "/requests",
        anchor: "requests-list",
        kind: "point",
        ...TOUR_STEP_COPY.requestsList,
      },
      {
        route: "/settings",
        anchor: "settings-sharpening",
        kind: "point",
        ...TOUR_STEP_COPY.settingsSharpening,
      },
    ],
  },
];

/**
 * An internal tour that exercises the engine in the browser check. Only offered
 * behind the test-only flag `TOUR_DEMO_FLAG`. It crosses from Hollows to Requests.
 */
export const DEMO_TOUR: TourDescriptor = {
  overview: true,
  id: "demo",
  label: "Review equipment",
  module: "sharpening",
  ranks: ["administrator", "sharpener"],
  version: 1,
  where: "/hollows",
  steps: [
    {
      route: "/hollows",
      anchor: "hollows-ring",
      kind: "point",
      title: "Ring life",
      body: "Each ring shows its cycles left.",
    },
    {
      route: "/hollows",
      anchor: "hollows-start",
      kind: "point",
      title: "Pick your hollows",
      body: "Choose the hollows you sharpen.",
    },
    {
      route: "/hollows",
      anchor: "hollows-availability",
      kind: "do",
      act: "Choose",
      title: "Set availability",
      body: "Choose which hollows people can reserve.",
    },
    {
      route: "/hollows",
      anchor: "availability-save",
      within: "dialog",
      kind: "do",
      act: "Save",
      title: "Save your choice",
      body: "Check which hollows players can reserve.",
    },
    {
      route: "/hollows",
      anchor: "hollows-record",
      kind: "point",
      title: "Record usage",
      body: "Record finished work to track ring life.",
    },
    {
      route: "/requests",
      anchor: "requests-list",
      kind: "point",
      title: HOLLOW_REQUESTS,
      body: "Players ask for hollows you don’t offer yet.",
    },
  ],
};
/** localStorage key the browser check sets to offer the demo tour. */
export const TOUR_DEMO_FLAG = "sharpen-tour-demo";

/** Every tour whose progress may be stored. */
export const KNOWN_TOURS: readonly TourDescriptor[] = [...TOURS, DEMO_TOUR];
export const tourById = (
  id: unknown,
  tours: readonly TourDescriptor[] = KNOWN_TOURS,
) => tours.find((tour) => tour.id === id);

function serverSettings(tour: TourDescriptor) {
  return (
    tour.surface === undefined &&
    !tour.requires?.length &&
    tour.ranks.length === 1 &&
    tour.ranks[0] === "administrator"
  );
}

/** Recheck rank and module requirements on the client and at every read and write. */
export function toursFor(
  tours: readonly TourDescriptor[],
  who: { modules: ReadonlySet<string>; ranks: ReadonlySet<TourRank> },
) {
  return tours.filter(
    (tour) =>
      (tour.module === "server"
        ? serverSettings(tour)
        : who.modules.has(tour.module) &&
          (tour.requires ?? []).every((id) => who.modules.has(id))) &&
      tour.ranks.some((rank) => who.ranks.has(rank)),
  );
}

export type TourStatus = "started" | "dismissed" | "done";
export const TOUR_STATUSES: readonly TourStatus[] = [
  "started",
  "dismissed",
  "done",
];
export type TourProgress = {
  status: TourStatus;
  step: number;
  version: number;
  updatedAt: number;
};

const order: Record<TourStatus, number> = { started: 0, dismissed: 1, done: 2 };

/**
 * The stored progress after a write. A later version always wins, so a version bump starts
 * afresh; an earlier version, or a lower status of the same version, or an earlier step of a started tour, is ignored, so a replay
 * or a stale tab never turns "done" back into "started".
 */
export function mergeProgress(
  stored: TourProgress | undefined,
  incoming: TourProgress,
): TourProgress {
  if (!stored || incoming.version > stored.version) return incoming;
  if (incoming.version < stored.version) return stored;
  if (order[incoming.status] < order[stored.status]) return stored;
  if (incoming.status === stored.status && incoming.step === stored.step)
    return stored;
  // A late repeat of an earlier step never moves a started tour back.
  if (
    incoming.status === "started" &&
    stored.status === "started" &&
    incoming.step < stored.step
  )
    return stored;
  return incoming;
}

/**
 * Whether to offer the tour: never seen, seen only in an earlier version, or started and never
 * finished or dismissed (a tour that ended quietly, or a closed tab, is offered again).
 */
export const shouldOffer = (
  tour: Pick<TourDescriptor, "version">,
  stored: Pick<TourProgress, "version" | "status"> | undefined,
) => !stored || stored.version < tour.version || stored.status === "started";

/** Where a started tour picks up after a reload: the stored step of the current version. */
export const resumeStep = (
  tour: Pick<TourDescriptor, "version" | "steps">,
  stored: TourProgress | undefined,
) =>
  stored?.status === "started" &&
  stored.version === tour.version &&
  stored.step < tour.steps.length
    ? stored.step
    : 0;

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** Sentence case: a capital first letter and no capital word after it but a proper noun. */
function caseProblem(text: string) {
  const [first, ...rest] = words(text);
  if (first && first[0] !== first[0]?.toUpperCase())
    return "start it with a capital";
  const loud = rest.find(
    (word) =>
      /^[A-Z]/.test(word) && !PROPER.has(word.replace(/[^\w’'-]+$/, "")),
  );
  return loud ? `use sentence case (“${loud}”)` : null;
}

/**
 * What is wrong with these tours. `anchors` holds the `data-tour` values found in each web
 * file's JSX, keyed by the file's path under `web/`; `pages` the router's paths.
 */
export function tourProblems(
  tours: readonly TourDescriptor[],
  anchors: ReadonlyMap<string, ReadonlySet<string>>,
  pages: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const [page] of Object.entries(TOUR_PAGES))
    if (!pages.has(page)) problems.push(`page ${page}: not a route`);
  const on = (page: string, anchor: string) =>
    [...(TOUR_PAGES[page as TourPage] ?? []), ...TOUR_SHELL].some((file) =>
      anchors.get(file)?.has(anchor),
    );
  for (const tour of tours) {
    const name = `tour ${tour.id}`;
    if (ids.has(tour.id)) problems.push(`${name}: id used twice`);
    ids.add(tour.id);
    const modules = [...(tour.requires ?? [])];
    if (tour.module === "server") {
      if (!serverSettings(tour))
        problems.push(
          `${name}: server tours require Front Office administrator access only`,
        );
    } else modules.unshift(tour.module);
    for (const id of modules)
      if (!(TOUR_MODULES as readonly string[]).includes(id))
        problems.push(`${name}: unknown module ${id}`);
    if (!tour.ranks.length) problems.push(`${name}: no ranks`);
    for (const rank of tour.ranks)
      if (!(TOUR_RANKS as readonly string[]).includes(rank))
        problems.push(`${name}: unknown rank ${rank}`);
    if (!Number.isInteger(tour.version) || tour.version < 1)
      problems.push(`${name}: version must be a whole number from 1`);
    if (!tour.steps.length) problems.push(`${name}: no steps`);
    if (tour.steps[0] && tour.where !== tour.steps[0].route)
      problems.push(`${name}: offered on ${tour.where}, starts elsewhere`);
    tour.steps.forEach((step, index) => {
      const at = `${name} step ${index + 1}`;
      const before = tour.steps[index - 1];
      if (!Object.hasOwn(TOUR_PAGES, step.route)) {
        problems.push(`${at}: ${step.route} is not a tour page`);
        return;
      }
      for (const anchor of [step.anchor, step.narrowAnchor])
        if (anchor && !on(step.route, anchor))
          problems.push(
            `${at}: no data-tour="${anchor}" on ${step.route} in the web source`,
          );
      if (
        !fixedPage(step.route) &&
        before &&
        before.route !== step.route &&
        before.kind !== "do"
      )
        problems.push(`${at}: reach ${step.route} through a do step`);
      if (!step.title.trim()) problems.push(`${at}: no title`);
      if (words(step.title).length > TITLE_WORDS)
        problems.push(`${at}: title longer than ${TITLE_WORDS} words`);
      if (/[.!]$/.test(step.title.trim()))
        problems.push(`${at}: no period after the title`);
      if (step.body && words(step.body).length > BODY_WORDS)
        problems.push(`${at}: body longer than ${BODY_WORDS} words`);
      for (const text of [step.title, step.body ?? ""]) {
        const problem = text && caseProblem(text);
        if (problem) problems.push(`${at}: "${text}": ${problem}`);
      }
    });
  }
  return problems;
}
