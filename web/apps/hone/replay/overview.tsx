import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { filmClock } from "../../../../src/team/film-facts";
import type { Film } from "../../../../src/team/film-types";
import { GameFigures } from "../../../brand/game-figures";
import { reportLabel } from "./scope";
import type { Window } from "./timeline";

// This is the report's attributed ice time. Camera detections can have
// gaps, overlap one another or show a bench, and never become shift times.
export function Overview({
  report,
  grounded,
  comparing,
  scope,
  shift,
  goals,
}: {
  report: Film;
  grounded?: number;
  comparing?: number;
  scope?: Window;
  shift?: number;
  goals?: Scrimmage["goals"];
}) {
  const label = reportLabel(report.number, grounded, comparing);
  if (!label) return null;
  const period = scope && shift !== undefined && goals ? scope : undefined;
  const inShift =
    period && goals?.filter((g) => g.at >= period.start && g.at < period.end);
  const scored = inShift
    ? inShift.filter((g) => g.forTeam).length
    : report.goalsFor;
  const allowed = inShift ? inShift.length - scored : report.goalsAgainst;
  const time = period ? period.end - period.start : report.seconds;
  return (
    <section className="hone-rink__figures">
      <h3>
        {period && shift !== undefined
          ? `Shift ${shift + 1}`
          : "Video estimates"}{" "}
        · {label}
      </h3>
      <GameFigures
        items={[
          { label: period ? "Length" : "Ice time", value: filmClock(time) },
          ...(!period && report.role === "skater"
            ? [
                {
                  label: report.shifts === 1 ? "Shift" : "Shifts",
                  value: report.shifts,
                },
              ]
            : []),
          {
            label: "For",
            full: period ? "Goals during the shift" : "Goals for while on ice",
            value: scored,
          },
          {
            label: "Against",
            full: period
              ? "Goals against during the shift"
              : "Goals against while on ice",
            value: allowed,
          },
        ]}
      />
    </section>
  );
}
