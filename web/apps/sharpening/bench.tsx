import { Link, useSearch } from "@tanstack/react-router";
import { ChevronDown, Keyboard, ScanLine } from "lucide-react";
import { cycles, pairs, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { WORK_GRACE_SECONDS, workEndsAt } from "../../../src/session-state";
import type { sessionReview } from "../../../src/sharpening/work";
import { SessionHero, useChangeMotion } from "../../brand";
import type { EventRoster } from "../../client";
import { grindPaths } from "../../routes";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { sessionWhen, sessionZone } from "../../session-clock";
import { Button } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";

export type GrindActions = {
  onScan: () => void;
  onFind: () => void;
  onCode: () => void;
  onImage: () => void;
  onSwitch: () => void;
  scanning: boolean;
  reviewing: boolean;
};

type Review = ReturnType<typeof sessionReview>;

export function BenchHeader({
  event,
  review,
  now,
  actions,
  blocked,
  onUsage,
}: {
  event: EventRoster;
  review: Review;
  now: number;
  actions: GrindActions;
  blocked: boolean;
  onUsage: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const duration = !!(event.capacity && event.slotMinutes);
  const zone =
    duration && event.timeZone && sessionZone(event.startsAt, event.timeZone);
  return (
    <header className="grind-bench">
      <SessionHero
        title={event.description}
        when={
          <span className="grind-time">
            <span>
              {sessionWhen(event, now)}
              {zone && ` ${zone}`}
            </span>
            {event.capacity > 0 && (
              <span>
                {event.reservations.length} of {event.capacity} booked
              </span>
            )}
            {duration && now >= workEndsAt(event) - WORK_GRACE_SECONDS ? (
              <span>
                {WALK_IN} until {clock(workEndsAt(event), event.timeZone)}
              </span>
            ) : (
              event.slotMinutes > 0 && (
                <span className="grind-slot">
                  {event.slotMinutes} min slots
                </span>
              )
            )}
          </span>
        }
        actions={
          <>
            <Button
              variant="quiet"
              className="grind-meter"
              onClick={onUsage}
              aria-label="Ring usage"
              data-tour="grind-usage-link"
            >
              <span>
                {review.pairs === null ? "Pairs unknown" : pairs(review.pairs)}
              </span>
              {review.cycles === null ? "Usage unknown" : cycles(review.cycles)}
              <ChevronDown size={16} aria-hidden />
            </Button>
            <Button
              className="grind-code"
              aria-haspopup="dialog"
              onClick={actions.onCode}
              disabled={blocked}
            >
              <Keyboard size={18} aria-hidden /> Enter code
            </Button>
            <Button
              variant="primary"
              data-tour="grind-scan"
              onClick={actions.onScan}
              disabled={blocked}
            >
              <ScanLine size={18} aria-hidden /> Scan label
            </Button>
            <RowMenu label="Session actions">
              <RowMenuItem onClick={actions.onFind} disabled={blocked}>
                Find player
              </RowMenuItem>
              <RowMenuItem
                className="grind-code-option"
                onClick={actions.onCode}
                disabled={blocked}
              >
                Enter code
              </RowMenuItem>
              <RowMenuItem onClick={actions.onImage} disabled={blocked}>
                Scan image
              </RowMenuItem>
              <RowMenuItem onClick={actions.onSwitch}>
                Switch session
              </RowMenuItem>
              <RowMenuItem
                render={
                  <Link
                    to={grindPaths.sessions}
                    search={scopedSearch(search, guild, { session: event.id })}
                  />
                }
              >
                Session details
              </RowMenuItem>
            </RowMenu>
          </>
        }
      />
    </header>
  );
}

export function RosterHeading({ review }: { review: Review }) {
  const { reviewed, total } = review;
  const ref = useChangeMotion<HTMLSpanElement>(reviewed, "count");
  return (
    <header
      className="session-work__heading grind-roster-heading"
      data-tour="grind-review"
    >
      <h2>Skates</h2>
      {total > 0 && (
        <span className="grind-progress" aria-live="polite" aria-atomic="true">
          <span ref={ref}>
            {reviewed} of {total} reviewed
          </span>
          {total <= 24 && (
            <span aria-hidden className="nr-capacity__ticks">
              {Array.from({ length: total }, (_, index) => (
                <i
                  // biome-ignore lint/suspicious/noArrayIndexKey: The meter has fixed positions.
                  key={index}
                  className={index < reviewed ? "on" : undefined}
                />
              ))}
            </span>
          )}
        </span>
      )}
    </header>
  );
}
