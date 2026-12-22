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

/** The whole recording on one line: shifts, goals, goalie clips and gaps.
 * A clip inside another page takes the line alone, over its own length. */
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
  clip,
}: {
  seconds: number;
  spans: Window[];
  log: Log;
  now: number;
  /** What the strip above shows, as the fan between the two. */
  strip?: number;
  cuts?: readonly Segment[];
  sightings?: readonly number[];
  /** What the line is about right now. */
  of?: "shot" | "goal" | "sight";
  seek(seconds: number): void;
  hold(): () => void;
  skip?(direction: 1 | -1): void;
  disabled?: boolean;
  clip?: Window;
}) {
  const [aim, setAim] = useState<number>();
  const from = clip?.start ?? 0;
  const to = clip?.end ?? (seconds || 1);
  const total = to - from || 1;
  const part = (t: number) => (t - from) / total;
  const inside = (t: number) => t >= from && t <= to;
  const within = (start: number, end: number) => ({
    start: Math.max(from, start),
    end: Math.min(to, end),
  });
  const drag = useDrag({
    disabled,
    hold,
    seek: (p) => seek(from + p * total),
  });
  const at = drag.at ?? Math.max(0, Math.min(1, part(now)));
  const shown = spans
    .map(({ start, end }) => within(start, end))
    .filter(({ start, end }) => end > start);
  const missing = gaps(shown);
  const say = drag.at ?? aim;
  const nothing =
    say !== undefined &&
    !shown.some(({ start, end }) => say >= part(start) && say <= part(end));
  const control = activeControl(log.controls, now);
  const stops = log.entries.filter((entry) => entry.shift === undefined);
  function keys(event: React.KeyboardEvent) {
    const step = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
    }[event.key];
    const next =
      event.key === "Home"
        ? from
        : event.key === "End"
          ? to
          : step && now + step * (event.shiftKey ? 5 : 1);
    if (next === undefined || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    seek(Math.max(from, Math.min(to, next)));
  }
  const line = (
    <div
      ref={drag.ref}
      className="hone-game-line"
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      aria-label={`${clip ? "Game clock" : "The whole game"}${missing.length ? `, ${missing.length} ${missing.length === 1 ? "gap" : "gaps"} in the film` : ""}`}
      aria-valuemin={Math.round(from)}
      aria-valuemax={Math.round(to)}
      aria-valuenow={Math.round(now)}
      aria-valuetext={`${replayClock(now)} of ${replayClock(to)}${control ? `, ${controlLabels[control.control]}` : ""}`}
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
      {shown.map(({ start, end }) => (
        <i
          key={start}
          className="hone-game-line__rail"
          style={
            {
              "--p": part(start),
              width: `${((end - start) / total) * 100}%`,
            } as React.CSSProperties
          }
        />
      ))}
      {log.shifts.map((shift) => {
        const { start, end } = within(shift.at, shift.end ?? shift.at);
        return (
          end >= start && (
            <i
              key={shift.at}
              className="hone-game-line__shift"
              style={
                {
                  "--p": part(start),
                  "--w": (end - start) / total,
                } as React.CSSProperties
              }
            />
          )
        );
      })}
      {missing.map(({ start }) => (
        <i
          key={start}
          className="hone-game-line__gap"
          style={{ "--p": part(start) } as React.CSSProperties}
        />
      ))}
      {stops
        .filter((entry) => inside(atEvent(entry)))
        .map((entry) => (
          <i
            key={`${atEvent(entry)} ${entry.name}`}
            className={
              entry.goal ? "hone-game-line__goal" : "hone-game-line__shot"
            }
            data-us={(!entry.goal && entry.forTeam) || undefined}
            data-mine={(entry.goal && entry.forTeam) || undefined}
            data-them={(entry.goal && !entry.forTeam) || undefined}
            style={{ "--p": part(atEvent(entry)) } as React.CSSProperties}
          />
        ))}
      {cuts
        .filter((cut) => inside(cut.start))
        .map((cut) => (
          <i
            key={cut.start}
            className="hone-game-line__net"
            style={{ "--p": part(cut.start) } as React.CSSProperties}
          >
            {net}
          </i>
        ))}
      {sightings?.filter(inside).map((seen) => (
        <i
          key={seen}
          className="hone-game-line__sight"
          style={{ "--p": part(seen) } as React.CSSProperties}
        />
      ))}
      <i className="hone-game-line__at" />
      <span
        className="hone-game-line__say"
        hidden={say === undefined}
        style={{ "--aim": say ?? 0 } as React.CSSProperties}
        aria-hidden
      >
        {nothing ? "No film" : replayClock(from + (say ?? 0) * total)}
      </span>
    </div>
  );
  if (clip)
    return (
      <div
        className="hone-game-line__clip hone-glass__face"
        style={{ "--now": at } as React.CSSProperties}
      >
        {line}
      </div>
    );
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
        onClick={() => skip?.(-1)}
      >
        <SkipBack aria-hidden />
      </button>
      {line}
      <button
        type="button"
        aria-label="On to the next moment"
        title="Next moment"
        disabled={disabled || !neighbor(stops, now, 1)}
        onClick={() => skip?.(1)}
      >
        <SkipForward aria-hidden />
      </button>
    </div>
  );
}
