import { SkipBack, SkipForward } from "lucide-react";
import { useState } from "react";
import { activeControl, atEvent, controlLabels, type Log } from "./game-log";
import type { Segment } from "./paired";
import { replayClock, type Window } from "./timeline";
import { useDrag } from "./use-drag";
import { gaps, neighbor } from "./way";

const net = (
  <svg viewBox="0 0 16 14" width="16" height="14" aria-hidden>
    <path
      d="M2 13V3l2-2h8l2 2v10M2 5h12M2 9h12M6 1v12M10 1v12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    />
  </svg>
);

/** The whole recording on one line: shifts, goals, goalie clips and gaps. */
export function GameLine({
  seconds,
  spans,
  log,
  now,
  strip,
  cuts = [],
  sightings,
  of,
  seek,
  hold,
  skip,
  disabled,
}: {
  seconds: number;
  spans: Window[];
  log: Log;
  now: number;
  /** What the strip above shows, as the fan between the two. */
  strip: number;
  cuts?: readonly Segment[];
  sightings?: readonly number[];
  /** What the line is about right now. */
  of?: "shot" | "goal" | "sight";
  seek(seconds: number): void;
  hold(): () => void;
  skip(direction: 1 | -1): void;
  disabled?: boolean;
}) {
  const [aim, setAim] = useState<number>();
  const total = seconds || 1;
  const drag = useDrag({ disabled, hold, seek: (part) => seek(part * total) });
  const at = drag.at ?? Math.min(1, now / total);
  const missing = gaps(spans);
  const say = drag.at ?? aim;
  const nothing =
    say !== undefined &&
    !spans.some(({ start, end }) => say * total >= start && say * total <= end);
  const control = activeControl(log.controls, now);
  const stops = log.entries.filter((entry) => entry.shift === undefined);
  function keys(event: React.KeyboardEvent) {
    const step = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
    }[event.key];
    const to =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? total
          : step && now + step * (event.shiftKey ? 5 : 1);
    if (to === undefined || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    seek(Math.max(0, Math.min(total, to)));
  }
  return (
    <div
      className="hone-game-line__gamebar"
      style={{ "--now": at, "--strip": strip } as React.CSSProperties}
    >
      <span className="hone-game-line__gamebar-fan" aria-hidden />
      <button
        type="button"
        aria-label="Back to the last moment"
        title="Last moment"
        disabled={disabled || !neighbor(stops, now, -1)}
        onClick={() => skip(-1)}
      >
        <SkipBack aria-hidden />
      </button>
      <div
        ref={drag.ref}
        className="hone-game-line"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-label={`The whole game${missing.length ? `, ${missing.length} ${missing.length === 1 ? "gap" : "gaps"} in the film` : ""}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(now)}
        aria-valuetext={`${replayClock(now)} of ${replayClock(total)}${control ? `, ${controlLabels[control.control]}` : ""}`}
        data-of={of}
        onKeyDown={keys}
        onPointerDown={drag.onPointerDown}
        onPointerMove={({ clientX, pointerType, currentTarget }) => {
          if (pointerType !== "mouse") return;
          const box = currentTarget.getBoundingClientRect();
          setAim(Math.max(0, Math.min(1, (clientX - box.left) / box.width)));
        }}
        onPointerLeave={() => setAim(undefined)}
      >
        {spans.map(({ start, end }) => (
          <i
            key={start}
            className="hone-game-line__rail"
            style={
              {
                "--p": start / total,
                width: `${((end - start) / total) * 100}%`,
              } as React.CSSProperties
            }
          />
        ))}
        {log.shifts.map((shift) => (
          <i
            key={shift.at}
            className="hone-game-line__shift"
            style={
              {
                "--p": shift.at / total,
                "--w": ((shift.end ?? shift.at) - shift.at) / total,
              } as React.CSSProperties
            }
          />
        ))}
        {missing.map(({ start }) => (
          <i
            key={start}
            className="hone-game-line__gap"
            style={{ "--p": start / total } as React.CSSProperties}
          />
        ))}
        {stops.map((entry) => (
          <i
            key={`${atEvent(entry)} ${entry.name}`}
            className={
              entry.goal ? "hone-game-line__goal" : "hone-game-line__shot"
            }
            data-us={(!entry.goal && entry.forTeam) || undefined}
            data-mine={(entry.goal && entry.forTeam) || undefined}
            data-them={(entry.goal && !entry.forTeam) || undefined}
            style={{ "--p": atEvent(entry) / total } as React.CSSProperties}
          />
        ))}
        {cuts.map((cut) => (
          <i
            key={cut.start}
            className="hone-game-line__net"
            style={{ "--p": cut.start / total } as React.CSSProperties}
          >
            {net}
          </i>
        ))}
        {sightings?.map((seen) => (
          <i
            key={seen}
            className="hone-game-line__sight"
            style={{ "--p": seen / total } as React.CSSProperties}
          />
        ))}
        <i className="hone-game-line__at" />
        <span
          className="hone-game-line__say"
          hidden={say === undefined}
          style={{ "--aim": say ?? 0 } as React.CSSProperties}
          aria-hidden
        >
          {nothing ? "No film" : replayClock((say ?? 0) * total)}
        </span>
      </div>
      <button
        type="button"
        aria-label="On to the next moment"
        title="Next moment"
        disabled={disabled || !neighbor(stops, now, 1)}
        onClick={() => skip(1)}
      >
        <SkipForward aria-hidden />
      </button>
    </div>
  );
}
