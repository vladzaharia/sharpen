import { ArrowUpRight } from "lucide-react";
import {
  ActionLink,
  Disclosure,
  ListRow,
  Meter,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import type { Recap } from "../../../../src/team/coaching/view";
import {
  comparableFilm,
  filmClock,
  filmFacts,
} from "../../../../src/team/film-facts";
import { GameFigures } from "../../../brand/game-figures";
import { plural, stamp } from "../../../team/format";

type Facts = ReturnType<typeof filmFacts>;

function ShiftLengths({ review }: { review: Recap }) {
  const lengths = review.shiftSeconds;
  if (review.role !== "skater" || !lengths || lengths.length < 2) return null;
  const shifts = lengths.map((seconds, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: The source identifies a shift by its ordinal within this game.
    <li key={i + 1}>
      <span className="hr-meta">Shift {i + 1}</span>
      <strong>{filmClock(seconds)}</strong>
    </li>
  ));
  if (lengths.length <= 4)
    return (
      <ol className="hr-lengths" aria-label="Shift lengths">
        {shifts}
      </ol>
    );
  return (
    <Disclosure summary="Shift lengths">
      <ol className="hr-lengths" aria-label="Shift lengths">
        {shifts}
      </ol>
    </Disclosure>
  );
}

export function Measured({ review, facts }: { review: Recap; facts: Facts }) {
  const net = review.role === "goalie";
  const { ice, average, longest, source } = facts;
  return (
    <section className="hr-tight hr-measured">
      <div className="hr-spread">
        <h3>Video estimates</h3>
        {source && (
          <ActionLink href={source} target="_blank" rel="noopener noreferrer">
            Open report <ArrowUpRight size={16} aria-hidden />
          </ActionLink>
        )}
      </div>
      <div className="hr-ice">
        <GameFigures
          items={[
            { label: net ? "In net" : "Ice time", value: ice },
            ...(!net
              ? [
                  {
                    label: review.shifts === 1 ? "Shift" : "Shifts",
                    value: review.shifts,
                  },
                ]
              : []),
            ...(average ? [{ label: "Average", value: average }] : []),
            ...(longest && review.shifts > 1
              ? [{ label: "Longest", value: longest }]
              : []),
          ]}
        />
        <ShiftLengths review={review} />
      </div>
      <div className="hr-spread">
        <span className="hr-meta">
          On-ice goals · {review.goalsFor} for · {review.goalsAgainst} against
        </span>
        {!net && !!review.estimatedEdges && (
          <span className="hr-meta">
            {review.estimatedEdges === 1
              ? "1 estimated start or end"
              : `${review.estimatedEdges} estimated starts or ends`}
          </span>
        )}
      </div>
    </section>
  );
}

function share(value: number) {
  if (value < 1) return "<1%";
  if (value > 99 && value < 100) return ">99%";
  return `${Math.round(value)}%`;
}

export function IceDetails({ review, facts }: { review: Recap; facts: Facts }) {
  const { zones, overlaps, ice } = facts;
  if (review.role !== "skater") return null;
  const partners = overlaps.map((p) => (
    <Meter
      key={p.number}
      label={`#${p.number}`}
      value={p.percent}
      valueText={`${p.time} · ${share(p.percent)}`}
    />
  ));
  return (
    <>
      {(zones.length > 0 || review.located !== undefined) && (
        <section className="hr-tight">
          <div className="hr-spread">
            <h3>Zone time</h3>
            <span className="hr-meta">
              {review.located === undefined
                ? "Located time only"
                : `${review.located}% of ice time located`}
            </span>
          </div>
          <GameFigures
            items={zones.map((z) => ({
              label: z.label,
              value: `${z.percent}%`,
            }))}
          />
        </section>
      )}
      {partners.length > 0 && (
        <section className="hr-tight">
          <div className="hr-spread">
            <h3>Shared ice</h3>
            <span className="hr-meta">Share of {ice} on ice</span>
          </div>
          {partners.length === 1 ? (
            partners[0]
          ) : (
            <Panel className="hr-partners">
              {partners.slice(0, 3)}
              {partners.length > 3 && (
                <Disclosure
                  summary={`${partners.length - 3} more ${partners.length === 4 ? "jersey" : "jerseys"}`}
                >
                  <div className="hr-stack">{partners.slice(3)}</div>
                </Disclosure>
              )}
            </Panel>
          )}
        </section>
      )}
    </>
  );
}

export function IceHistory({
  review,
  reviews,
  open,
}: {
  review: Recap;
  reviews: Recap[];
  open: (game: string) => void;
}) {
  if (!review.kind) return null;
  const rows = reviews
    .filter((r) => comparableFilm(review, r))
    .sort((a, b) => b.startsAt - a.startsAt);
  if (rows.length < 2) return null;
  const title =
    review.kind === "scrimmage"
      ? "Recent scrimmages"
      : review.kind === "practice"
        ? "Recent practices"
        : "Recent games";
  return (
    <section className="hr-tight">
      <h3>{title}</h3>
      <RowList label={title} cells={{ last: true }}>
        {rows.map((r) => {
          const current = r.gameId === review.gameId;
          const facts = filmFacts(r);
          const label = stamp(r.startsAt);
          const details =
            r.role === "goalie"
              ? `${facts.ice} in net`
              : [
                  `${facts.ice} on ice`,
                  plural(r.shifts, "shift"),
                  r.shifts > 1 && facts.longest && `${facts.longest} longest`,
                ]
                  .filter(Boolean)
                  .join(" · ");
          return (
            <ListRow
              key={r.gameId}
              aria-current={current ? "true" : undefined}
              name={
                <span className={current ? "hr-count" : undefined}>
                  {label}
                  {title === "Recent games" && ` · ${r.title}`}
                </span>
              }
              meta={details}
              open={
                current ? undefined : (
                  <button type="button" onClick={() => open(r.gameId)} />
                )
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}
