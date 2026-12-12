import type { ReactNode } from "react";
import { type GameTime, gameTime } from "./clock";
import { useChangeMotion } from "./motion";
import { SegmentScore, SegmentTime } from "./segment";

const marks = Array.from({ length: 60 }, (_, i) => ({
  rotation: `rotate(${i * 6} 120 120)`,
  major: i % 5 === 0,
}));

/** The dial supplements the written value. No guessed progress when a
 * deadline, a score or a work total hasn't arrived. */
function Dial({
  label,
  ticks,
  children,
  detail,
  value,
}: {
  label: ReactNode;
  ticks?: number | null;
  children?: ReactNode;
  detail?: ReactNode;
  value?: number | string;
}) {
  const ref = useChangeMotion<HTMLDivElement>(value, "count");
  return (
    <div className="game-hero__when">
      {ticks != null && (
        <svg className="sport-dial" viewBox="0 0 240 240" aria-hidden="true">
          {marks.map(({ rotation, major }, i) => (
            <path
              key={rotation}
              d={major ? "M120 6v12" : "M120 6v6"}
              transform={rotation}
              strokeWidth={major ? 3 : 2}
              data-lit={i < ticks || undefined}
            />
          ))}
          <circle
            cx="120"
            cy="120"
            r="94"
            fill="none"
            stroke="currentColor"
            opacity=".18"
          />
        </svg>
      )}
      <span className="game-hero__top">{label}</span>
      {children != null && (
        <div className="sport-reading" ref={ref}>
          {children}
        </div>
      )}
      {detail && <span className="sport-detail">{detail}</span>}
    </div>
  );
}

export type GameScore = {
  left: number | null;
  right: number | null;
};

/** Scores follow the order of the two teams on screen, including away games. */
export function GameDial({
  score,
  ...game
}: GameTime & { score?: GameScore | null }) {
  const left = score?.left;
  const right = score?.right;
  const scored = left != null && right != null;
  const state = game.state ?? (scored ? "final" : "scheduled");
  const { label, detail, ticks, time, struck } = gameTime({ ...game, state });
  const reading =
    time && game.startsAt !== null ? (
      <SegmentTime
        time={time}
        dateTime={new Date(game.startsAt * 1000).toISOString()}
      />
    ) : null;
  const final = state === "final";
  return (
    <Dial label={label} ticks={ticks} detail={detail} value={state}>
      {final && scored ? (
        <SegmentScore home={left} away={right} />
      ) : struck && reading ? (
        <s>{reading}</s>
      ) : (
        reading
      )}
    </Dial>
  );
}

export function ProgressDial({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  if (total <= 0 || value < 0 || value > total) return null;
  // Show a tick for any progress, and leave a gap until the last item.
  const ticks =
    value === total ? 60 : Math.min(59, Math.ceil((60 * value) / total));
  return (
    <Dial
      label={label}
      ticks={ticks}
      detail={`${total - value} left`}
      value={value}
    >
      <b className="nr-seg nr-seg--hero">
        {value}
        <small> of {total}</small>
      </b>
    </Dial>
  );
}

export { Dial };
