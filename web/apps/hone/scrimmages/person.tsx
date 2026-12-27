import { type CSSProperties, type ReactNode, useState } from "react";
import { Button, Climb, Sweater } from "../../../../packages/ui/src";
import type {
  Scrimmage,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmFacts } from "../../../../src/team/film-facts";
import { plural } from "../../../team/format";
import { clothFor, type clothOf } from "./cloth";

export function Figures({
  items,
}: {
  items: readonly { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="hone-scrim__figures">
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const ends = {
  Offensive: "Their end",
  Neutral: "Middle",
  Defensive: "Our end",
} as Record<string, string>;

/** Where the skater was, on the rink itself. */
function Zones({ skater }: { skater: ScrimmageSkater }) {
  const { zones } = filmFacts(skater);
  if (!zones.length) return null;
  return (
    <section>
      <Climb as="h3">
        <span>Zone time</span>
        {skater.located !== undefined && (
          <small>{skater.located}% seen on film</small>
        )}
      </Climb>
      <dl className="hone-scrim__zones">
        {zones.map(({ label, percent }) => (
          <div key={label} data-zone={label}>
            <dd>
              {percent}
              <small>%</small>
            </dd>
            <dt>{ends[label] ?? label}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Who shared the ice, the longest first. */
function Shared({
  session,
  skater,
  colors,
  choose,
  busy,
}: {
  session: Scrimmage;
  skater: ScrimmageSkater;
  colors: ReturnType<typeof clothOf>;
  choose(number: number): void;
  busy: boolean;
}) {
  const { overlaps, ice } = filmFacts(skater, session.myNumber);
  const [all, showAll] = useState(false);
  if (!overlaps.length) return null;
  const known = new Set(session.skaters.map(({ number }) => number));
  const most = Math.max(...overlaps.map(({ percent }) => percent));
  const shown = all ? overlaps : overlaps.slice(0, 6);
  return (
    <section>
      <Climb as="h3">
        <span>Shared ice</span>
        <small>of {ice}</small>
      </Climb>
      <ul className="hone-scrim__shared">
        {shown.map(({ number, time, percent }) => (
          <li key={number}>
            <Mate
              label={`#${number}${number === session.myNumber ? ", you" : ""}, ${time}`}
              busy={busy}
              go={known.has(number) ? () => choose(number) : undefined}
            >
              <Sweater number={String(number)} colors={colors} />
              <i style={{ "--share": percent / most } as CSSProperties} />
              <span>{time}</span>
            </Mate>
          </li>
        ))}
      </ul>
      {overlaps.length > shown.length && (
        <Button variant="quiet" onClick={() => showAll(true)}>
          {plural(overlaps.length - shown.length, "more jersey")}
        </Button>
      )}
    </section>
  );
}

/** Leads to a jersey's own page. One that has none is only told. */
function Mate({
  label,
  busy,
  go,
  children,
}: {
  label: string;
  busy: boolean;
  go?: () => void;
  children: ReactNode;
}) {
  return go ? (
    <button type="button" disabled={busy} aria-label={label} onClick={go}>
      {children}
    </button>
  ) : (
    <div role="img" aria-label={label}>
      {children}
    </div>
  );
}

/** One jersey's evening. */
export function Person({
  session,
  skater,
  name,
  choose,
  busy,
  link,
  children,
}: {
  session: Scrimmage;
  skater: ScrimmageSkater;
  name?: string;
  choose(number: number): void;
  busy: boolean;
  /** Whose jersey it is, for those who may say so. */
  link?: ReactNode;
  children?: ReactNode;
}) {
  const { ice, average, longest } = filmFacts(skater);
  const mine = skater.number === session.myNumber;
  const colors = clothFor(session, skater.number);
  const edges = skater.estimatedEdges;
  return (
    <section
      className="hone-scrim__person"
      aria-label={mine ? "You" : `#${skater.number}`}
    >
      <div className="hone-scrim__time">
        <Climb as="h2">On the ice</Climb>
        <strong style={{ "--chars": ice.length } as CSSProperties}>
          {ice}
        </strong>
        <Sweater number={String(skater.number)} name={name} colors={colors} />
      </div>
      {!!edges && (
        <p className="hone-scrim__note">
          {edges === 1
            ? "1 start or end is estimated"
            : `${edges} starts or ends are estimated`}
        </p>
      )}
      <Figures
        items={[
          {
            label: skater.shifts === 1 ? "Shift" : "Shifts",
            value: skater.shifts,
          },
          ...(average ? [{ label: "Average", value: average }] : []),
          ...(longest && skater.shifts > 1
            ? [{ label: "Longest", value: longest }]
            : []),
          {
            label: "Goals while on",
            value: `${skater.goalsFor}–${skater.goalsAgainst}`,
          },
        ]}
      />
      {link}
      <Zones skater={skater} />
      <Shared
        key={skater.number}
        session={session}
        skater={skater}
        colors={colors}
        choose={choose}
        busy={busy}
      />
      {children && <div className="hone-scrim__acts">{children}</div>}
    </section>
  );
}
