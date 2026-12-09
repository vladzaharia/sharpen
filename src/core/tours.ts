/**
 * Guided tours as data, shared by the Worker and the web app (settings design 7). No Worker
 * imports here. A tour belongs to one module and to the ranks it is written for; each step
 * points at a `data-tour` anchor in the web source, which `scripts/check-tours.mjs` checks.
 */

/**
 * The modules a tour can belong to. Local stub with the shape of the module registry:
 * S10 replaces it with `MODULE_IDS` and `ModuleId` from `./module-registry` (S01a).
 */
export const TOUR_MODULES = ["sharpening", "team"] as const;
export type TourModule = (typeof TOUR_MODULES)[number];

/** The ranks a tour is written for. A person sees a tour when they hold any of its ranks. */
export const TOUR_RANKS = [
  "administrator",
  "manager",
  "sharpener",
  "captain",
  "alternate",
] as const;
export type TourRank = (typeof TOUR_RANKS)[number];

export type TourStep = {
  /** The `data-tour` value of the element the step points at. */
  anchor: string;
  /** `point` shows the anchor; `do` asks the person to use it, so the card offers its action and Skip. */
  kind: "point" | "do";
  /** Up to `TITLE_WORDS` words. */
  title: string;
  /** Up to `BODY_WORDS` words. */
  body?: string;
  /** A `do` step's card button: the anchor's own label. */
  action?: string;
};

export type TourDescriptor = {
  id: string;
  module: TourModule;
  ranks: readonly TourRank[];
  /** Raising it offers the tour again to everyone who saw an earlier version. */
  version: number;
  /** The page the tour is offered on. */
  where: string;
  steps: readonly TourStep[];
};

/** Copy limits for step text (design 7.3). */
export const TITLE_WORDS = 4;
export const BODY_WORDS = 10;

/** The tours people are offered. The real tours arrive with S10. */
export const TOURS: readonly TourDescriptor[] = [];

/**
 * An internal tour that exercises the engine in the browser check. Never offered: it starts
 * only behind the test-only flag `TOUR_DEMO_FLAG`.
 */
export const DEMO_TOUR: TourDescriptor = {
  id: "demo",
  module: "sharpening",
  ranks: ["administrator", "sharpener"],
  version: 1,
  where: "/hollows",
  steps: [
    {
      anchor: "hollows-ring",
      kind: "point",
      title: "Ring life",
      body: "Each ring shows its cycles left.",
    },
    {
      anchor: "hollows-start",
      kind: "point",
      title: "Pick your hollows",
      body: "Choose the hollows you sharpen.",
    },
    {
      anchor: "hollows-availability",
      kind: "do",
      title: "Set availability",
      body: "Choose which hollows people can reserve.",
      action: "Manage availability",
    },
    {
      anchor: "hollows-record",
      kind: "point",
      title: "Record usage",
      body: "Log finished work to track ring life.",
    },
  ],
};
/** localStorage key the browser check sets to start the demo tour. */
export const TOUR_DEMO_FLAG = "sharpen-tour-demo";

/** Every tour whose progress may be stored. */
export const KNOWN_TOURS: readonly TourDescriptor[] = [...TOURS, DEMO_TOUR];
export const tourById = (id: unknown) =>
  KNOWN_TOURS.find((tour) => tour.id === id);

/** The tours this person may take: the module is on and they hold one of the tour's ranks. */
export function toursFor(
  tours: readonly TourDescriptor[],
  who: { modules: ReadonlySet<string>; ranks: ReadonlySet<TourRank> },
) {
  return tours.filter(
    (tour) =>
      who.modules.has(tour.module) &&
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
 * afresh; an earlier version, or a lower status of the same version, is ignored, so a replay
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
  return incoming;
}

/** Whether to offer the tour: never seen, or seen only in an earlier version. */
export const shouldOffer = (
  tour: Pick<TourDescriptor, "version">,
  stored: Pick<TourProgress, "version"> | undefined,
) => !stored || stored.version < tour.version;

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** What is wrong with these tours, given the `data-tour` anchors found in the web source. */
export function tourProblems(
  tours: readonly TourDescriptor[],
  anchors: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const tour of tours) {
    const name = `tour ${tour.id}`;
    if (ids.has(tour.id)) problems.push(`${name}: id used twice`);
    ids.add(tour.id);
    if (!(TOUR_MODULES as readonly string[]).includes(tour.module))
      problems.push(`${name}: unknown module ${tour.module}`);
    if (!tour.ranks.length) problems.push(`${name}: no ranks`);
    for (const rank of tour.ranks)
      if (!(TOUR_RANKS as readonly string[]).includes(rank))
        problems.push(`${name}: unknown rank ${rank}`);
    if (!Number.isInteger(tour.version) || tour.version < 1)
      problems.push(`${name}: version must be a whole number from 1`);
    if (!tour.where.startsWith("/"))
      problems.push(`${name}: page must be a path`);
    if (!tour.steps.length) problems.push(`${name}: no steps`);
    tour.steps.forEach((step, index) => {
      const at = `${name} step ${index + 1}`;
      if (!anchors.has(step.anchor))
        problems.push(`${at}: no data-tour="${step.anchor}" in the web source`);
      if (!step.title.trim()) problems.push(`${at}: no title`);
      if (words(step.title) > TITLE_WORDS)
        problems.push(`${at}: title longer than ${TITLE_WORDS} words`);
      if (step.body && words(step.body) > BODY_WORDS)
        problems.push(`${at}: body longer than ${BODY_WORDS} words`);
      for (const text of [step.title, step.body ?? ""])
        if (text && text[0] !== text[0]?.toUpperCase())
          problems.push(`${at}: start "${text}" with a capital`);
      if (step.kind === "do" && !step.action?.trim())
        problems.push(`${at}: a do step needs its action label`);
      if (step.kind === "point" && step.action)
        problems.push(`${at}: only a do step has an action`);
    });
  }
  return problems;
}
