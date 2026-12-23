import { CalendarClock } from "lucide-react";
import type { iceCoverage } from "./ice-listings";
import { Trouble } from "./trouble";

/** Which rink's times are not all here, with the way to its site when it is one rink. */
export const IceGap = ({
  coverage: { label, rink },
}: {
  coverage: NonNullable<ReturnType<typeof iceCoverage>>;
}) => (
  <Trouble
    sign={<CalendarClock aria-hidden />}
    action={
      rink && (
        <a
          className="calendar-schedule__trouble-link"
          href={rink.url}
          target="_blank"
          rel="noreferrer"
        >
          Rink site
        </a>
      )
    }
  >
    {rink ? rink.label : label}
  </Trouble>
);

export const IceFailed = ({
  children,
  retry,
}: {
  children: string;
  retry(): void;
}) => (
  <Trouble
    failed
    action={
      <button
        type="button"
        className="calendar-schedule__trouble-link"
        onClick={retry}
      >
        Try again
      </button>
    }
  >
    {children}
  </Trouble>
);
