import type { ReactNode } from "react";
import {
  Disclosure,
  ListRow,
  Meter,
  RowList,
} from "../../../../packages/ui/src";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import {
  type Scrimmage,
  type ScrimmageSkater,
  sessionJersey,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock, filmFacts } from "../../../../src/team/film-facts";
import { GameFigures } from "../../../brand/game-figures";
import { dayLabel, plural } from "../../../team/format";

const sessionLabel = (session: Scrimmage) =>
  `${dayLabel(session.startsAt, null)}, ${session.date.slice(0, 4)}`;

export type Selection = {
  session: Scrimmage;
  skater: ScrimmageSkater;
};

/** Display the recorded intervals on a common faceoff clock. A shift
 * crossing a goal time is not evidence of who was on ice for the goal. */
function ShiftTrack({ session, skater }: Selection) {
  const duration = session.endsAt - session.startsAt;
  if (!(duration > 0)) return null;
  const shifts = skater.shiftStarts.flatMap((at, i) => {
    const seconds = skater.shiftSeconds[i];
    if (seconds === undefined || !(seconds > 0)) return [];
    const start = Math.max(0, at);
    const end = Math.min(duration, at + seconds);
    if (!(end > start)) return [];
    return [{ start, end, label: `${filmClock(start)}–${filmClock(end)}` }];
  });
  if (!shifts.length) return null;
  return (
    <span className="hsc-track">
      <span className="sr-only">{shifts.map((s) => s.label).join(", ")}</span>
      {shifts.map(({ start, end, label }) => (
        <span
          key={label}
          className="hsc-interval"
          style={{
            insetInlineStart: `${(100 * start) / duration}%`,
            inlineSize: `${(100 * (end - start)) / duration}%`,
          }}
        />
      ))}
    </span>
  );
}

export function SkaterHeading({ session }: { session: Scrimmage }) {
  const duration = session.endsAt - session.startsAt;
  return (
    <div className="hsc-scale">
      <h2>Skaters</h2>
      <div className="hsc-meta" aria-hidden>
        <span>{filmClock(0)}</span>
        <span>{filmClock(Math.floor(duration / 2))}</span>
        <span>{filmClock(duration)}</span>
      </div>
    </div>
  );
}

export function JerseyList({
  rows,
  current,
  choose,
  personal,
  busy,
}: {
  rows: Selection[];
  personal?: boolean;
  current?: Selection;
  choose: (row: Selection) => void;
  busy: boolean;
}) {
  return (
    <RowList
      label={
        personal
          ? "My scrimmages by date"
          : current
            ? `Jersey #${current.skater.number} by date`
            : "Skaters"
      }
      cells={{ last: true }}
    >
      {rows.map((row) => {
        const { session, skater } = row;
        const selected = current?.session.date === session.date;
        const name = current
          ? personal
            ? `${sessionLabel(session)} · ${sessionJersey(session, skater.number)}`
            : sessionLabel(session)
          : `Jersey #${skater.number}${session.myNumber === skater.number ? " · you" : ""}`;
        return (
          <ListRow
            key={current ? session.date : skater.number}
            aria-current={selected ? "date" : undefined}
            name={name}
            meta={
              <>
                <span>
                  {filmFacts(skater).ice} on ice ·{" "}
                  {plural(skater.shifts, "shift")}
                </span>
                {!current && <ShiftTrack {...row} />}
              </>
            }
            open={
              selected ? undefined : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => choose(row)}
                />
              )
            }
          />
        );
      })}
    </RowList>
  );
}

export function JerseySummary({
  skater,
  color,
  compare,
  children,
}: {
  skater: ScrimmageSkater;
  color?: number;
  children?: ReactNode;
  compare?: ReactNode;
}) {
  const { ice, average, longest } = filmFacts(skater);
  const onIce = (
    <span className="hsc-meta">
      On-ice goals · {skater.goalsFor} for · {skater.goalsAgainst} against
    </span>
  );
  return (
    <section className="hsc-stack">
      <div className="hsc-line">
        <h2>Video estimates</h2>
        {color !== undefined && (
          <span className="hsc-meta">
            {printLabel(printKey(skater.number, color))}
          </span>
        )}
      </div>
      <GameFigures
        items={[
          { label: "Ice time", value: ice },
          {
            label: skater.shifts === 1 ? "Shift" : "Shifts",
            value: skater.shifts,
          },
          ...(average ? [{ label: "Average", value: average }] : []),
          ...(longest && skater.shifts > 1
            ? [{ label: "Longest", value: longest }]
            : []),
        ]}
      />
      {compare ? (
        <Disclosure
          className="hsc-compare"
          summary={
            <>
              <span>Compare dates</span>
              {onIce}
            </>
          }
        >
          {compare}
        </Disclosure>
      ) : (
        onIce
      )}
      {children}
    </section>
  );
}
export function JerseyZones({ skater }: Pick<Selection, "skater">) {
  const { zones } = filmFacts(skater);
  return (
    (zones.length > 0 || skater.located !== undefined) && (
      <section className="hsc-stack">
        <div className="hsc-line">
          <h2>Zone time</h2>
          <span className="hsc-meta">
            {skater.located === undefined
              ? "Located time only"
              : `${skater.located}% of ice time located`}
          </span>
        </div>
        <GameFigures
          items={zones.map(({ label, percent }) => ({
            label,
            value: `${percent}%`,
          }))}
        />
      </section>
    )
  );
}
export function JerseyDetails({ skater, session }: Selection) {
  const { overlaps, ice } = filmFacts(skater, session.myNumber);
  const shared = overlaps.map(({ number, time, percent }) => (
    <Meter key={number} label={`#${number}`} value={percent} valueText={time} />
  ));
  return (
    <>
      {shared.length > 0 && (
        <section className="hsc-stack">
          <div className="hsc-line">
            <h2>Shared ice</h2>
            <span className="hsc-meta">Share of {ice} on ice</span>
          </div>
          {shared.slice(0, 3)}
          {shared.length > 3 && (
            <Disclosure
              summary={`${shared.length - 3} more ${shared.length === 4 ? "jersey" : "jerseys"}`}
            >
              <div className="hsc-stack">{shared.slice(3)}</div>
            </Disclosure>
          )}
        </section>
      )}
    </>
  );
}
