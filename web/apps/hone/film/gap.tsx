import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { move, Plate } from "../../../../packages/ui/src";
import href from "./gap.css?url";
import { gapScale } from "./gap-state";
import type { Playhead } from "./playhead";
import { FilmStyles } from "./styles";

const at = (share: number) => ({ "--at": share }) as CSSProperties;

/** How far off it was, measured: "0.4 s early". */
export function TimeGap({
  value,
  unit = "s",
  word,
  from,
  to,
  you,
  who = "You",
  them,
  sign,
  good,
  room,
  film,
}: {
  /** As it is said: "0.4". */
  value: string;
  unit?: string;
  /** "early", "late", "before the shot". */
  word: string;
  /** When you were there, and when the other was, in seconds of the film. */
  from: number;
  to: number;
  /** The number on your plate. */
  you?: string;
  who?: string;
  them: string;
  sign?: ReactNode;
  /** On time or better. */
  good?: boolean;
  /** Seconds of room on both sides. */
  room?: number;
  /** Shows on the rule where the film stands. */
  film?: Playhead;
}) {
  const fill = useRef<HTMLSpanElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const { share, ticks } = gapScale(from, to, room);
  const first = from <= to;

  useLayoutEffect(() => {
    if (!fill.current) return;
    const transformOrigin = first ? "0 0" : "100% 0";
    const drawn = move(
      fill.current,
      [
        { transform: "scaleX(0)", transformOrigin },
        { transform: "scaleX(1)", transformOrigin },
      ],
      { ms: 420, delay: 80 },
    );
    return () => drawn.stop();
  }, [first]);
  useEffect(() => {
    if (!film) return;
    const { share } = gapScale(from, to, room);
    const tell = () => {
      const mark = head.current;
      if (!mark) return;
      const where = share(film.state.seconds);
      mark.hidden = where < 0 || where > 1;
      mark.style.setProperty("--at", where.toFixed(4));
    };
    tell();
    return film.subscribe(tell);
  }, [film, from, to, room]);

  return (
    <div className="hone-gap" data-good={good ? "" : undefined}>
      <FilmStyles href={href} />
      <p className="hone-gap__say">
        <b>{value}</b> {unit} {word}
      </p>
      <div
        className="hone-gap__rule"
        role="img"
        aria-label={`${who} ${first ? "before" : "after"} ${them}`}
      >
        {ticks.map(({ share, long }) => (
          <i
            key={share}
            className="hone-gap__tick"
            data-long={long || undefined}
            style={{ left: `${share * 100}%` }}
          />
        ))}
        <span
          ref={fill}
          className="hone-gap__fill"
          style={
            {
              "--from": share(Math.min(from, to)),
              "--to": share(Math.max(from, to)),
            } as CSSProperties
          }
        />
        <span
          className="hone-gap__post"
          data-left={first || undefined}
          style={at(share(from))}
        >
          {who}
          {you !== undefined && <Plate number={you} me />}
        </span>
        <span
          className="hone-gap__post"
          data-left={!first || undefined}
          style={at(share(to))}
        >
          {sign}
          {them}
        </span>
        {film && <span ref={head} className="hone-gap__head" hidden />}
      </div>
    </div>
  );
}
