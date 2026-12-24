import { CalendarX } from "lucide-react";
import { Block, Clock } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { apart, timeParts } from "../player/next/words";
import { awayZone } from "./dates";
import type { CalendarItem } from "./model";
import { IceGuide } from "./row";
import { waitsOf } from "./waits";
import { dayParts, dayWords, shortPlace } from "./words";

/** The plans of the days in their order. Two stripes that touch never have the same paint. */
export function dayBlocks(
  visible: { item: CalendarItem; day: string }[],
  zone: string,
  today: string,
  open: string | null,
  /** The plan whose line a tour points at. */
  guided?: string,
) {
  const place = shortPlace(visible.map(({ item }) => item.look.place));
  const opened = visible.findIndex(({ item }) => item.key === open);
  let above: Paint | undefined;
  return visible.map(({ item, day }, at) => {
    const more = visible[at - 1]?.day === day;
    const own = item.look.off ? "steel" : item.look.paint;
    // A further plan of a day is a dark line, whatever its paint.
    const paint = more ? own : apart(own, above);
    above = more ? undefined : paint;
    return dayBlock(item, {
      day,
      zone,
      today: day === today,
      past: day < today,
      more,
      paint,
      place,
      before: at < opened,
      guided: item.key === guided,
    });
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
    place,
    before,
    guided,
  }: {
    day: string;
    zone: string;
    more: boolean;
    today: boolean;
    past: boolean;
    paint: Paint;
    /** A rink in as few words as tell it from the others. */
    place(name: string): string;
    /** It comes before the open one, and stays above it. */
    before: boolean;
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
  const states = [
    ...(look.off
      ? [{ sign: <CalendarX key="off" aria-hidden />, text: look.off }]
      : []),
    ...(look.states ?? []),
  ];
  return (
    <Block
      key={item.key}
      id={item.key}
      paint={paint}
      pinned={before}
      bar={waitsOf(look)}
      line={more}
      tour={guided ? "player-ice-time" : undefined}
      shut={{
        name: look.name,
        sign: (
          <span
            className="calendar-schedule__day"
            data-more={more || undefined}
            data-today={today || undefined}
            data-off={look.off && true}
            data-versus={look.versus || undefined}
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
            {states.length > 0 && (
              <span className="calendar-schedule__day-states">
                {states.map(({ sign, text }) => (
                  <span key={text}>
                    {sign}
                    {text}
                  </span>
                ))}
              </span>
            )}
            {look.score ? (
              <span className="calendar-schedule__day-score">
                <b>{look.score.digits}</b>
                <small>{look.score.word}</small>
              </span>
            ) : (
              !look.off && (
                <span className="calendar-schedule__day-when">
                  <time dateTime={at}>
                    {time.time}
                    <small>
                      {time.suffix}
                      {away && ` ${away}`}
                    </small>
                  </time>
                  {look.place && <span>{place(look.place)}</span>}
                </span>
              )
            )}
          </>
        ),
      }}
      opened={{
        sign: look.sign,
        name: `${look.versus ? "vs " : ""}${look.name}`,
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
