import { SkipBack, SkipForward } from "lucide-react";
import { useMemo, useState } from "react";
import { clockSlider } from "./clock-slider";
import { atEvent, type Log } from "./game-log";
import { reelHead, reelSeek, reelSlider, ShiftBlocks } from "./my-shifts";
import type { Segment } from "./paired";
import { type Reel, shiftAt } from "./reel";
import { replayClock, type Window } from "./timeline";
import { useDrag } from "./use-drag";
import { gaps, isMoment, neighbor } from "./way";

/** A goalie clip. */
export const net = (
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
  cuts = [],
  sightings,
  of,
  seek,
  hold,
  skip,
  open,
  disabled,
  mine,
  reel,
  reelName,
  hop,
}: {
  seconds: number;
  spans: Window[];
  log: Log;
  now: number;
  cuts?: readonly Segment[];
  sightings?: readonly number[];
  /** What the line is about right now. */
  of?: "shot" | "goal" | "sight";
  seek(seconds: number): void;
  hold(): () => void;
  skip?(direction: 1 | -1): void;
  /** The question standing open, as `stopKey` names it. */
  open?: string;
  disabled?: boolean;
  /** My shifts by the record of the game. They stand for the listed ones. */
  mine?: readonly Window[];
  /** Nothing but my shifts is played: the line is about them alone. */
  reel?: Reel;
  /** Whose shifts, where they are not mine. */
  reelName?: string;
  hop?(to: number): void;
}) {
  const [aim, setAim] = useState<number>();
  const total = seconds || 1;
  const part = (t: number) => t / total;
  const drag = useDrag({
    disabled,
    hold,
    seek: reel && hop ? reelSeek(reel, hop) : (p) => seek(p * total),
  });
  const at = reel
    ? reelHead(reel, now)
    : (drag.at ?? Math.max(0, Math.min(1, part(now))));
  const shifts = reel?.shifts ?? mine;
  const missing = gaps(spans);
  const say = drag.at ?? aim;
  const nothing =
    say !== undefined &&
    !spans.some(({ start, end }) => say >= part(start) && say <= part(end));
  const stops = useMemo(() => log.entries.filter(isMoment), [log]);
  // One mark for each, kept while the playhead moves along.
  const marks = useMemo(
    () =>
      stops.map((entry) => (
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
      )),
    [stops, total],
  );
  const line = (
    <div
      ref={drag.ref}
      className="hone-game-line"
      {...(reel && hop
        ? reelSlider(reel, hop, reelName)
        : clockSlider({
            name: "The whole game",
            range: { start: 0, end: total },
            now,
            spans,
            controls: log.controls,
            seek,
            disabled,
          }))}
      data-of={of}
      data-reel={reel ? "" : undefined}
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
              "--p": part(start),
              width: `${((end - start) / total) * 100}%`,
            } as React.CSSProperties
          }
        />
      ))}
      {shifts?.length ? (
        <ShiftBlocks shifts={shifts} total={total} reel={reel} />
      ) : (
        log.shifts.map((shift) => (
          <i
            key={shift.at}
            className="hone-game-line__shift"
            style={
              {
                "--p": part(shift.at),
                "--w": part((shift.end ?? shift.at) - shift.at),
              } as React.CSSProperties
            }
          />
        ))
      )}
      {missing.map(({ start }) => (
        <i
          key={start}
          className="hone-game-line__gap"
          style={{ "--p": part(start) } as React.CSSProperties}
        />
      ))}
      {log.controls.map(
        ({ start, end, control }) =>
          // Loose or contested, neither team has it.
          control !== "loose" &&
          control !== "contested" && (
            <i
              key={start}
              className="hone-game-line__has"
              data-us={control !== "theirs" || undefined}
              style={
                {
                  "--p": part(start),
                  "--w": part(end - start),
                } as React.CSSProperties
              }
            />
          ),
      )}
      {marks}
      {cuts.map((cut) => (
        <i
          key={cut.start}
          className="hone-game-line__net"
          style={{ "--p": part(cut.start) } as React.CSSProperties}
        >
          {net}
        </i>
      ))}
      {sightings?.map((seen) => (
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
        {reel
          ? `Shift ${shiftAt(reel.shifts, say ?? 0) + 1}`
          : nothing
            ? "No film"
            : replayClock((say ?? 0) * total)}
      </span>
    </div>
  );
  return (
    <div
      className="hone-game-line__gamebar"
      style={{ "--now": at } as React.CSSProperties}
    >
      <button
        type="button"
        aria-label={reel ? "Shift before" : "Back to the last moment"}
        title={reel ? "Shift before" : "Last moment"}
        disabled={disabled || (reel ? !reel.at : !neighbor(stops, now, -1))}
        onClick={() => skip?.(-1)}
      >
        <SkipBack aria-hidden />
      </button>
      {line}
      <button
        type="button"
        aria-label={reel ? "Next shift" : "On to the next moment"}
        title={reel ? "Next shift" : "Next moment"}
        disabled={
          disabled ||
          (reel
            ? reel.at + 1 >= reel.shifts.length
            : !neighbor(stops, now, 1, open))
        }
        onClick={() => skip?.(1)}
      >
        <SkipForward aria-hidden />
      </button>
    </div>
  );
}
