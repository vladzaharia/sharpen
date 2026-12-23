import type { Attempt } from "../../../../src/sync-history";
import { Styles } from "../../../shell/styles";
import { traceWords } from "../sync-words";
import css from "./trace.css?url";

/** The last attempts of a sync, oldest first. One slat is one attempt, never a stretch of time. */
export function Trace({
  attempts,
  count = 10,
  big = false,
  running = false,
}: {
  /** Newest first, as the server gives them. */
  attempts: readonly Attempt[];
  count?: number;
  big?: boolean;
  /** An update of this source is on its way. */
  running?: boolean;
}) {
  const shown = attempts.slice(0, count).reverse();
  if (!shown.length) return null;
  return (
    <>
      <Styles href={css} />
      <span
        className="office-trace__line"
        data-big={big || undefined}
        data-running={running || undefined}
      >
        <span className="sr-only">{traceWords(shown)}</span>
        {shown.map((attempt, index) => (
          <i
            key={attempt.id}
            data-outcome={attempt.outcome}
            style={running ? { animationDelay: `${index * 45}ms` } : undefined}
          />
        ))}
      </span>
    </>
  );
}

/** What the heights and the colours of the slats mean. */
export function TraceKey({ className = "" }: { className?: string }) {
  return (
    <>
      <Styles href={css} />
      <ul className={`office-trace__key ${className}`} aria-label="Key">
        <li>
          <i /> Updated
        </li>
        <li>
          <i data-outcome="Retrying" /> Retrying or skipped
        </li>
        <li>
          <i data-outcome="Failed" /> Failed
        </li>
      </ul>
    </>
  );
}
