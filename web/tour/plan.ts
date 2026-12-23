import {
  fixedPage,
  onPage,
  resumeStep,
  shouldOffer,
  type TourDescriptor,
  type TourProgress,
  type TourStep,
} from "../../src/core/tours";
import type { TourPlan } from "./context";

export type Page = {
  pathname: string;
  search: Readonly<Record<string, string | undefined>>;
};

export const matches = (step: TourStep, page: Page) =>
  onPage(step.route, page.pathname) &&
  Object.entries(step.search ?? {}).every(
    ([key, value]) => page.search[key] === value,
  );

export function planTour(
  tour: TourDescriptor,
  plan: TourPlan | undefined,
  reach: (route: string) => boolean,
  scheduler: boolean,
  pathname?: string,
): TourDescriptor {
  const steps =
    plan?.steps?.flatMap((name) => {
      // A selected game shares controls on Home and its own detail page.
      const candidates = tour.steps.filter(({ anchor }) => anchor === name);
      const step =
        (pathname && candidates.find((item) => onPage(item.route, pathname))) ||
        candidates[0];
      return step ? [step] : [];
    }) ?? tour.steps;
  return {
    ...tour,
    steps: steps.filter(
      (step) =>
        reach(step.route) && (step.anchor !== "sessions-schedule" || scheduler),
    ),
  };
}

/** Never invent a missing record to enter a parameterized page. */
export function canEnter(
  tour: TourDescriptor,
  page: Page,
  visible: ReadonlySet<string>,
  lead?: TourPlan["lead"],
) {
  const step = tour.steps[0];
  return (
    !!step &&
    (matches(step, page)
      ? visible.has(step.anchor)
      : !step.within && (fixedPage(step.route) || !!lead))
  );
}

/** Initial and resumed invitations both wait for the right control on this
 * page. A partial plan uses the original step number for persistence. */
export function offerFor(
  jobs: readonly TourDescriptor[],
  plans: Readonly<Record<string, TourPlan>>,
  originals: readonly TourDescriptor[],
  progress: Readonly<Record<string, TourProgress>>,
  page: Page,
  visible: ReadonlySet<string>,
) {
  const offers = jobs.flatMap((tour) => {
    const stored = progress[tour.id];
    if (plans[tour.id]?.offer === false || !shouldOffer(tour, stored))
      return [];
    const source = originals.find((item) => item.id === tour.id);
    const previous = source?.steps[resumeStep(source, stored)];
    const resume =
      stored?.status === "started" && stored.version === tour.version;
    let at = resume && previous ? tour.steps.indexOf(previous) : 0;
    // A dismissed form is never reopened. Resume from the control that opens it.
    while (
      at > 0 &&
      !visible.has(tour.steps[at]?.anchor ?? "") &&
      tour.steps[at]?.route === tour.steps[at - 1]?.route
    )
      at--;
    const step = tour.steps[Math.max(0, at)];
    return step &&
      !step.within &&
      matches(step, page) &&
      visible.has(step.anchor)
      ? [{ tour, at: Math.max(0, at), resume }]
      : [];
  });
  return offers.find((job) => job.resume) ?? offers[0];
}

/** Whether the page no longer holds the work a running tour began with: it registered another
 * subject, or the job is gone. Work that is covered has withdrawn its plan, and while the page
 * loads, what is left does not speak for it: the next place may only be mounting. */
export function replaced({
  began,
  now,
  offered,
  resting,
  loading,
}: {
  began?: string;
  now?: string;
  offered: boolean;
  resting: boolean;
  loading: boolean;
}) {
  if (resting || loading) return false;
  return !offered || !!(began && now && began !== now);
}
