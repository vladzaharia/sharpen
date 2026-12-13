import { MapPin, UserRound } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { type Fact, FactsRow } from "./facts-row.js";
import { useChangeMotion } from "./motion.js";

export type SessionHeroProps = {
  title: string;
  heading?: "h1" | "h2" | "h3";
  ref?: Ref<HTMLElement>;
  headingId?: string;
  when?: ReactNode;
  rink?: string | null;
  staff?: string | null;
  reviewed?: number | null;
  total?: number | null;
  facts?: readonly Fact[];
  actions?: ReactNode;
  compact?: boolean;
};

/** Work totals include walk-ins and reviewed reservations, independent of
 * the active roster filter. Never infer them from available booking slots. */
export function SessionHero({
  title,
  ref,
  when,
  reviewed,
  total,
  rink,
  staff,
  facts = [],
  heading: Heading = "h1",
  headingId,
  actions,
  compact,
}: SessionHeroProps) {
  const progress =
    reviewed != null &&
    total != null &&
    Number.isInteger(reviewed) &&
    Number.isInteger(total) &&
    total > 0 &&
    reviewed >= 0 &&
    reviewed <= total
      ? `${reviewed} of ${total} reviewed`
      : undefined;
  const count = useChangeMotion<HTMLElement>(progress, "count");
  const schedule = useChangeMotion<HTMLSpanElement>(
    typeof when === "string" ? when : undefined,
    "receipt",
  );
  const items: Fact[] = [];
  if (rink?.trim()) items.push({ icon: MapPin, text: rink.trim() });
  if (staff?.trim()) items.push({ icon: UserRound, text: staff.trim() });
  items.push(...facts);
  return (
    <section
      ref={ref}
      className="sport-session"
      data-compact={compact || undefined}
    >
      <div className="session-title">
        <Heading id={headingId} tabIndex={headingId ? -1 : undefined}>
          {title}
        </Heading>
        {actions && <div className="sport-session__actions">{actions}</div>}
      </div>
      {(when || progress) && (
        <div className="session-when">
          {when && <span ref={schedule}>{when}</span>}
          {progress && (
            <strong
              className="session-reviewed"
              aria-live="polite"
              aria-atomic="true"
              ref={count}
            >
              {progress}
            </strong>
          )}
        </div>
      )}
      <FactsRow items={items} />
    </section>
  );
}
