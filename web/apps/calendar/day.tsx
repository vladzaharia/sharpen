import { CalendarX } from "lucide-react";
import { isValidElement, type ReactElement } from "react";
import { Block, Clock } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { apart, timeParts } from "../player/next/words";
import { awayZone } from "./dates";
import type { CalendarItem, DayState } from "./model";
import { IceGuide } from "./row";
import { waitsOf } from "./waits";
import { dayParts, dayWords } from "./words";

/** The lines drawn last, to hand a shut one to React as the very same element:
 * only the line that opens and the line that shuts are rendered again. */
export type DrawnLines = Map<string, { as: string; line: ReactElement }>;

/** What a shut line says. What stands under it is not drawn while it is shut. */
const said = (...parts: unknown[]) =>
  JSON.stringify(parts, (_, value) =>
    isValidElement(value)
      ? [
          typeof value.type === "string"
            ? value.type
            : (value.type as { name?: string }).name,
          value.props,
        ]
      : value,
  );

/** The plans of the days in their order. Two stripes that touch never have the same paint. */
export function dayBlocks(
  visible: { item: CalendarItem; day: string }[],
  zone: string,
  today: string,
  open: string | null,
  /** The plan whose line a tour points at. */
  guided?: string,
  /** For a list that is `steady`: its shut lines are drawn once. */
  drawn?: DrawnLines,
) {
  const opened = visible.findIndex(({ item }) => item.key === open);
  let above: Paint | undefined;
  return visible.map(({ item, day }, at) => {
    const more = visible[at - 1]?.day === day;
    const own = item.look.off ? "steel" : item.look.paint;
    // A further plan of a day is a dark line, whatever its paint.
    const paint = more ? own : apart(own, above);
    above = more ? undefined : paint;
    const how = {
      day,
      zone,
      today: day === today,
      past: day < today,
      more,
      paint,
      guided: item.key === guided,
    };
    // A list that reorders holds the lines above the open one in place.
    if (!drawn) return dayBlock(item, { ...how, before: at < opened });
    if (item.key === open) {
      drawn.delete(item.key);
      return dayBlock(item, how);
    }
    const as = said(how, item.look, item.startsAt, item.timeZone);
    const known = drawn.get(item.key);
    if (known?.as === as) return known.line;
    const line = dayBlock(item, how);
    drawn.set(item.key, { as, line });
    return line;
  });
}

/** One plan of the calendar. The first of a day has its paint and the date. A further one of
 * the same day is a dark line under it. */
function dayBlock(
  item: CalendarItem,
  {
    day,
    zone,
    more,
    today,
    past,
    paint,
    before,
    guided,
  }: {
    day: string;
    zone: string;
    more: boolean;
    today: boolean;
    past: boolean;
    paint: Paint;
    /** It comes before the open one, and stays above it. */
    before?: boolean;
    guided?: boolean;
  },
) {
  const { look, startsAt } = item;
  const { weekday, number } = dayParts(day);
  const there = item.timeZone ?? zone;
  const time = timeParts(startsAt, there);
  const away = awayZone(startsAt, there);
  const at = new Date(startsAt * 1000).toISOString();
  const sign = look.off ? <CalendarX aria-hidden /> : look.sign;
  const states: DayState[] = [
    ...(look.off
      ? [{ sign: <CalendarX key="off" aria-hidden />, text: look.off }]
      : []),
    ...(look.states ?? []),
  ];
  // A result and a plan that is off say no place; the opened line does.
  const where = !look.score && !look.off && look.place;
  const name = `${look.versus ? "vs " : ""}${look.name}`;
  return (
    <Block
      key={item.key}
      id={item.key}
      paint={paint}
      bar={waitsOf(look)}
      pinned={before}
      line={more}
      tour={guided ? "player-ice-time" : undefined}
      shut={{
        name,
        sign: (
          <span
            className="calendar-schedule__day"
            data-more={more || undefined}
            data-today={today || undefined}
            data-off={look.off && true}
          >
            <span className="calendar-schedule__day-date">
              <small>{weekday}</small>
              <b>{number}</b>
            </span>
            <span className="calendar-schedule__day-sign">{sign}</span>
          </span>
        ),
        fact: (
          <>
            {look.score ? (
              <span className="calendar-schedule__day-score">
                <b>{look.score.digits}</b>
                <small>{look.score.word}</small>
              </span>
            ) : (
              !look.off && (
                <time className="calendar-schedule__day-when" dateTime={at}>
                  {time.time}
                  <small>
                    {time.suffix}
                    {away && ` ${away}`}
                  </small>
                </time>
              )
            )}
            {(states.length > 0 || where) && (
              <span className="calendar-schedule__day-line">
                {states.length > 0 && (
                  <span data-facts>
                    {states.map(({ sign, text, short }) => (
                      <span key={text}>
                        {sign}
                        <span data-long={short && true}>{text}</span>
                        {short && <span data-short>{short}</span>}
                      </span>
                    ))}
                  </span>
                )}
                {where && <span data-place>{where}</span>}
              </span>
            )}
          </>
        ),
      }}
      opened={{
        sign: look.sign,
        name,
        fact: look.off ? (
          <>
            <span className="calendar-day__struck">
              <Clock {...time} dateTime={at} />
            </span>
            <small>
              {weekday} {number}
            </small>
          </>
        ) : past ? (
          dayWords(day)
        ) : look.end != null ? (
          look.end
        ) : (
          <>
            <Clock {...time} dateTime={at} />
            {look.word && <small>{look.word}</small>}
          </>
        ),
      }}
    >
      <IceGuide value={!!guided}>{item.body}</IceGuide>
    </Block>
  );
}
