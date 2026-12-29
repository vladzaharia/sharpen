import { type CSSProperties, type ReactNode, useState } from "react";
import {
  Button,
  Chips,
  JerseyDisc,
  Sweater,
} from "../../../../packages/ui/src";
import {
  type Scrimmage,
  type ScrimmageHistory,
  type ScrimmageSkater,
  skaterChoices,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmClock, filmFacts } from "../../../../src/team/film-facts";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import { clubDay } from "../club-zone";
import { FilmStyles } from "../film/styles";
import { Numbers } from "../one/numbers";
import { Row, Rows } from "../one/row";
import { replayClock } from "../replay/clock";
import { clothFor } from "../scrimmages/cloth";
import { scoring } from "../scrimmages/score";
import { Figures } from "./figures";
import { type Goal, goalsOf, lengthOf, shiftsOf, spread } from "./hour-model";
import css from "./scrimmage.css?url";

export const skaterOf = (session?: Scrimmage, number?: number) =>
  session?.skaters.find((s) => s.number === number);

/** Whose jersey it is. Only those who link jerseys are told. */
export function ownerOf(
  { roster }: Pick<ScrimmageHistory, "roster">,
  session: Scrimmage,
  number: number,
) {
  const link = session.links?.find((l) => !l.withheld && l.number === number);
  return link && roster?.find((p) => p.id === link.personId)?.name;
}

type Part = {
  session: Scrimmage;
  /** The jersey that is open. Without one the whole team is. */
  skater?: ScrimmageSkater;
  busy: boolean;
  nameOf: (number: number) => string | undefined;
  choose: (number?: number) => void;
};

/** The scrimmage in one strip, and what each part of it opens. */
export function Ice({
  staff,
  watch,
  ...part
}: Omit<Part, "busy"> & {
  staff: boolean;
  watch: (at: number, shift?: number) => void;
}) {
  const { session, skater, nameOf, choose } = part;
  const goals = goalsOf(session);
  const shifts = skater ? shiftsOf(session, skater) : [];
  const mine = skater !== undefined && skater.number === session.myNumber;
  const lists = [
    ...(skater
      ? [{ value: "shifts", label: "Shifts", count: shifts.length }]
      : []),
    ...(goals.length
      ? [{ value: "goals", label: "Goals", count: goals.length }]
      : []),
    ...(!skater && session.skaters.length
      ? [{ value: "skaters", label: "Skaters", count: session.skaters.length }]
      : []),
  ];
  const [asked, ask] = useState<string>();
  const list = lists.find((l) => l.value === asked) ?? lists[0];
  const longest = Math.max(0, ...shifts.map(({ from, to }) => to - from));
  const skaters = skaterChoices(session);
  return (
    <section className="hone-date__game">
      <FilmStyles href={css} />
      <h2 className="hone-date__h">Scrimmage</h2>
      <Strip
        goals={goals}
        shifts={shifts}
        length={lengthOf(session)}
        on={(goal) => !!skater && !!goal.onIce?.includes(skater.number)}
      />
      {skaters.length > 0 && (
        <Chips
          label="Jerseys"
          single
          value={[String(skater?.number ?? "all")]}
          options={[
            { value: "all", label: "All" },
            ...skaters.map(({ number }) => ({
              value: String(number),
              label:
                number === session.myNumber
                  ? `#${number}, you`
                  : [`#${number}`, nameOf(number)].filter(Boolean).join(" "),
            })),
          ]}
          onChange={([next]) =>
            choose(next && next !== "all" ? Number(next) : undefined)
          }
        />
      )}
      {lists.length > 1 && list && (
        <Chips
          label="Show"
          single
          value={[list.value]}
          options={lists}
          onChange={([next]) => next && ask(next)}
        />
      )}
      {list?.value === "shifts" && shifts.length > 0 && (
        <Rows label="Shifts" plain small>
          {shifts.map(({ index, from, to }) => (
            <Row
              key={index}
              name={`Shift ${index + 1}`}
              fact={replayClock(from)}
              end={filmClock(to - from)}
              note={
                shifts.length > 1 && to - from === longest
                  ? "Longest"
                  : undefined
              }
              onOpen={() => watch(from, index)}
            />
          ))}
        </Rows>
      )}
      {list?.value === "goals" && (
        <Rows label="Goals" plain small>
          {goals.map((goal, n) => (
            <Row
              key={`${goal.at}-${goal.title}`}
              item={`Goal ${n + 1}`}
              name={replayClock(goal.at)}
              fact={[goal.by, onIce(goal)].filter(Boolean).join(", ")}
              end={goal.title}
              note={
                skater && goal.onIce?.includes(skater.number)
                  ? `${mine ? "You were" : `#${skater.number} was`} on`
                  : undefined
              }
              onOpen={() => watch(goal.from)}
            />
          ))}
        </Rows>
      )}
      {list?.value === "skaters" && (
        <Rows label="Skaters">
          {skaters.map((one) => {
            const you = one.number === session.myNumber;
            const name = nameOf(one.number);
            return (
              <Row
                key={one.number}
                item={`#${one.number}`}
                still={
                  <JerseyDisc
                    number={one.number}
                    size={32}
                    variant={you ? "me" : "default"}
                  />
                }
                name={
                  you
                    ? "You"
                    : (name ?? (staff ? "Not linked" : `#${one.number}`))
                }
                fact={plural(one.shifts, "shift")}
                end={filmFacts(one).ice}
                onOpen={() => choose(one.number)}
              />
            );
          })}
        </Rows>
      )}
      {!session.skaters.length && (
        <p className="hone-date__none">No jerseys found</p>
      )}
    </section>
  );
}

function onIce({ onIce = [], unmatched = 0 }: Goal) {
  const words = [
    ...onIce.map((number) => `#${number}`),
    ...(unmatched ? [`${unmatched} not found`] : []),
  ];
  return words.length ? `on the ice ${words.join(", ")}` : "";
}

const share = (at: number) => `${at * 100}%`;

/** The goals stand where they fell, over the shifts of the open jersey. */
function Strip({
  goals,
  shifts,
  length,
  on,
}: {
  goals: Goal[];
  shifts: ReturnType<typeof shiftsOf>;
  length: number;
  on: (goal: Goal) => boolean;
}) {
  const wide = Math.min(12, 100 / Math.max(1, goals.length));
  const at = spread(
    goals.map((goal) => (goal.at / length) * 100 + wide / 2),
    wide,
    100,
  );
  const step =
    [60, 120, 300, 600, 1200].find((each) => length / each <= 4) ?? 1800;
  const ticks = [0, 1, 2, 3, 4, 5]
    .map((n) => n * step)
    .filter((tick) => tick < length * 0.92);
  return (
    <div className="hone-date__strip" aria-hidden="true">
      <div>
        <div className="hone-date__flags hone-scrimmage__lane">
          {goals.map((goal, n) => (
            <span
              key={`${goal.at}-${goal.title}`}
              className="hone-date__flag"
              data-ours={goal.forTeam ? "" : undefined}
              data-on={on(goal) ? "" : undefined}
              style={
                {
                  "--at": `${(at[n] ?? 0) - wide / 2}%`,
                  "--n": n,
                } as CSSProperties
              }
            >
              <b>{goal.title}</b>
            </span>
          ))}
          <div className="hone-scrimmage__shifts">
            {shifts.map(({ index, from, to }) => (
              <i
                key={index}
                style={
                  {
                    "--at": share(from / length),
                    "--wide": share((to - from) / length),
                    "--n": index,
                  } as CSSProperties
                }
              />
            ))}
          </div>
          {ticks.map((tick) => (
            <small
              key={tick}
              style={{ "--at": share(tick / length) } as CSSProperties}
            >
              {replayClock(tick)}
            </small>
          ))}
        </div>
      </div>
    </div>
  );
}

/** What the film says of the whole team. */
export function TeamFacts({ session }: { session: Scrimmage }) {
  return (
    <Figures
      items={[
        ...(session.offensive != null
          ? [
              {
                label: `Time in ${session.opponent}’s end`,
                value: `${Math.round(session.offensive)}%`,
              },
            ]
          : []),
        ...(session.skaters.length
          ? [{ label: "Skaters", value: session.skaters.length }]
          : []),
        { label: "Goals", value: session.goals.length },
        { label: "Length", value: filmClock(lengthOf(session)) },
      ]}
    />
  );
}

/** One jersey: its numbers where they do not stand above, and who shared its ice. */
export function Jersey({
  session,
  skater,
  own,
  busy,
  nameOf,
  choose,
  children,
}: Part & {
  skater: ScrimmageSkater;
  /** Its numbers stand on the page already. */
  own: boolean;
  children?: ReactNode;
}) {
  const [all, showAll] = useState(false);
  const { number, estimatedEdges: edges } = skater;
  const { overlaps } = filmFacts(skater, session.myNumber);
  const known = new Set(session.skaters.map((s) => s.number));
  const most = Math.max(...overlaps.map(({ percent }) => percent));
  const shown = all ? overlaps : overlaps.slice(0, 6);
  return (
    <>
      <section aria-label={own ? "On the ice" : `#${number}`}>
        {!own && (
          <>
            <h2 className="hone-date__h">
              {number === session.myNumber ? "You" : `#${number}`}
              {nameOf(number) && ` ${nameOf(number)}`}
            </h2>
            <Numbers film={skater} />
          </>
        )}
        {!!edges && (
          <p className="hone-date__none">
            {edges === 1
              ? "1 start or end is estimated"
              : `${edges} starts or ends are estimated`}
          </p>
        )}
        {children}
      </section>
      {overlaps.length > 0 && (
        <section>
          <h2 className="hone-date__h">Shared ice</h2>
          <ul className="hone-scrimmage__shared">
            {shown.map(({ number: mate, time, percent }) => (
              <li key={mate}>
                <Mate
                  label={`#${mate}${mate === session.myNumber ? ", you" : ""}, ${time}`}
                  busy={busy}
                  go={known.has(mate) ? () => choose(mate) : undefined}
                >
                  <Sweater
                    number={String(mate)}
                    colors={clothFor(session, number)}
                  />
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
      )}
    </>
  );
}

/** Leads to a jersey. One that nothing else is known of is only told. */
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

/** The dates of one jersey. A matching number on another date can belong to a
 * different skater, so one's own goes by the number one wore that day. */
export function jerseyDates(
  sessions: readonly Scrimmage[],
  number: number | undefined,
  mine: boolean,
) {
  if (number === undefined) return [];
  return sessions.flatMap((session) => {
    const skater = skaterOf(session, mine ? session.myNumber : number);
    return skater ? [{ session, skater }] : [];
  });
}

/** One jersey's time on the ice, date by date. */
export function ByDate({
  rows,
  number,
  mine,
  current,
  onClose,
  choose,
}: {
  rows: ReturnType<typeof jerseyDates>;
  number: number;
  mine: boolean;
  current: string;
  onClose: () => void;
  choose: (date: string, number: number) => void;
}) {
  const sum = (of: (skater: ScrimmageSkater) => number) =>
    rows.reduce((all, { skater }) => all + of(skater), 0);
  return (
    <Task
      title={mine ? "Your ice time" : `Ice time, #${number}`}
      paint="plus"
      onClose={onClose}
    >
      <Figures
        items={[
          {
            label: "Average",
            value: filmClock(sum((s) => s.seconds) / rows.length),
          },
          {
            label: "Goals while on",
            value: `${sum((s) => s.goalsFor)}–${sum((s) => s.goalsAgainst)}`,
          },
        ]}
      />
      <Rows label="Dates" plain>
        {rows.map(({ session, skater }) => (
          <Row
            key={session.date}
            name={clubDay(session.startsAt)}
            fact={`${scoring(session).score} vs ${session.opponent}`}
            end={filmFacts(skater).ice}
            note={plural(skater.shifts, "shift")}
            here={session.date === current}
            onOpen={() => choose(session.date, skater.number)}
          />
        ))}
      </Rows>
    </Task>
  );
}
