import { useLocation } from "@tanstack/react-router";
import { Compass } from "lucide-react";
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useRef,
} from "react";
import { TOUR_COPY } from "../../../src/copy";
import type { EventRoster } from "../../client";
import type { useReservationFilter } from "../../event-reservations";
import { grindPaths, isGrindPath } from "../../routes";
import { type TourPlan, useTourPlan, useTours } from "../../tour/context";
import { IconButton } from "../../ui";
import { useWorkDialog } from "./dialog";

const TourPicker = lazy(() => import("../../tour/picker"));
const off: TourPlan = { steps: [] };

// An open desktop draft stays mounted while Scan owns the page. Unregister
// its plan while hidden so returning to the bench restores the same task.
export const BehindScanner = createContext(false);

export function GrindPlans({
  pair = off,
  hollow = off,
  finish = off,
  receipt = off,
}: {
  pair?: TourPlan;
  hollow?: TourPlan;
  finish?: TourPlan;
  receipt?: TourPlan;
}) {
  useTourPlan("grindPair", pair);
  useTourPlan("grindHollow", hollow);
  useTourPlan("grindFinish", finish);
  useTourPlan("grindReceipt", receipt);
  return null;
}

export const walkSteps = ["grind-target", "grind-label-options", "grind-find"];
export const benchWalkSteps = walkSteps.map((name) =>
  name.replace("grind-", "grind-add-"),
);

/** One name for a skater’s work, so a tour follows it onto the pair’s page. */
export function workSubject(
  event: string | undefined,
  player: string,
  completed?: number | null,
  slot?: number,
) {
  return JSON.stringify([event, player, completed, slot]);
}

type Review = "booking" | "walk" | "cancelled";

export function receiptSteps(review: Review) {
  return [
    "grind-identity",
    review === "walk" ? "grind-walk-receipt" : "grind-receipt",
    ...(review === "booking" ? ["grind-correct"] : []),
  ];
}

function hollowSteps(booked: boolean, ready: boolean, changed: boolean) {
  return [
    booked ? "grind-requested" : "grind-preferred",
    "grind-actual",
    ...(ready ? ["grind-passes"] : []),
    ...(changed && ready ? ["grind-change"] : []),
  ];
}

function finishSteps(booked: boolean) {
  return [
    "grind-identity",
    ...(booked ? ["grind-outcome"] : []),
    "grind-complete",
  ];
}

/** The first pending slot is set by the session, independently of search.
 * A filtered-out player can never become an example for another pair. */
export function RosterTours({
  event,
  filter,
  canScan,
  bench,
}: {
  event: EventRoster;
  filter: ReturnType<typeof useReservationFilter>;
  canScan: boolean;
  bench: boolean;
}) {
  const { firstPending, reservations, latestReview } = filter;
  const empty =
    !event.reservations.length &&
    !event.walkups.length &&
    !event.walkIns.length;
  const next =
    bench && canScan && firstPending && reservations.includes(firstPending)
      ? firstPending
      : undefined;
  const subject =
    next && workSubject(event.id, next.user_id, undefined, next.slot);
  const receipt = latestReview && {
    subject: workSubject(
      event.id,
      latestReview.user_id,
      "slot" in latestReview
        ? latestReview.completed_at
        : latestReview.created_at,
      "slot" in latestReview ? latestReview.slot : undefined,
    ),
    steps: [
      "grind-reviewed-filter",
      "grind-open-receipt",
      ...receiptSteps(
        "slot" in latestReview
          ? event.status === "cancelled"
            ? "cancelled"
            : "booking"
          : "walk",
      ),
    ],
    offer: !next && !filter.term && !bench,
  };
  return (
    <GrindPlans
      pair={
        bench && canScan
          ? {
              subject: subject ?? event.id,
              offer: !filter.term && filter.review === "all",
              steps: empty
                ? ["grind-scan", "grind-empty-walk", ...walkSteps]
                : [
                    "grind-scan",
                    "grind-roster-search",
                    ...(next ? ["grind-open-pair"] : []),
                  ],
            }
          : undefined
      }
      hollow={
        next && {
          subject,
          offer: false,
          steps: [
            "grind-open-pair",
            ...hollowSteps(true, true, !!next.hollow_change),
          ],
        }
      }
      finish={
        next && {
          subject,
          offer: false,
          steps: ["grind-open-pair", ...finishSteps(true)],
        }
      }
      receipt={receipt}
    />
  );
}

/** A form is always manual. A stale read, correction, confirmation or
 * failed write cannot be treated as a fresh sharpening or a receipt. */
export function SelectedTours({
  player,
  event,
  completed,
  slot,
  review,
  booked = false,
  blocked = false,
  ready = false,
  changed = false,
  canSave = false,
}: {
  player: string;
  event?: string;
  completed?: number | null;
  slot?: number;
  review?: Review;
  booked?: boolean;
  blocked?: boolean;
  ready?: boolean;
  changed?: boolean;
  canSave?: boolean;
}) {
  const path = useLocation({ select: (l) => l.pathname });
  const behindScanner = useContext(BehindScanner);
  if (behindScanner || !isGrindPath(path)) return null;
  if (blocked) return <GrindPlans />;
  const subject = workSubject(event, player, completed, slot);
  const manual = (steps: string[]) => ({ subject, steps, offer: false });
  if (review) return <GrindPlans receipt={manual(receiptSteps(review))} />;
  if (path === grindPaths.history) return <GrindPlans />;
  return (
    <GrindPlans
      hollow={manual(hollowSteps(booked, ready, changed))}
      finish={canSave ? manual(finishSteps(booked)) : undefined}
    />
  );
}

/** The app switcher is inert behind a sheet. Expose the same picker
 * here, limited to the skater the operator has explicitly opened. */
export function WorkTours({ children }: { children?: ReactNode }) {
  const tours = useTours();
  const { value, show, grind } = useWorkDialog<true>();
  const trigger = useRef<HTMLButtonElement>(null);
  const items = tours?.items.filter(
    (t) => t.surface === "sharpening" && t.steps[0]?.within === "pane",
  );
  if (!grind || !tours || !items?.length) return children;
  return (
    <span className="work-pane-tools">
      <IconButton
        ref={trigger}
        variant="quiet"
        label={TOUR_COPY.button}
        aria-expanded={!!value}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <Compass size={19} aria-hidden />
      </IconButton>
      {value && (
        <Suspense fallback={null}>
          <TourPicker
            app="sharpening"
            anchor={trigger}
            items={items}
            close={() => show()}
            start={(tour) => {
              show();
              tours.start(tour);
            }}
          />
        </Suspense>
      )}
      {children}
    </span>
  );
}
