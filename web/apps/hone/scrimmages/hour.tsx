import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { onResize } from "../../../../packages/ui/src/climb";
import { feel } from "../../../../packages/ui/src/feel";
import { type Playhead, useFilmValue } from "../film";
import { replayClock } from "../replay/clock";
import {
  type Goal,
  goalAt,
  type Shift,
  scoreAt,
  shiftAt,
  spread,
  stepsOf,
  stopsOf,
} from "./hour-model";

export type Lane = { number: number; shifts: Shift[]; mine: boolean };

const at = (seconds: number, length: number) =>
  ({ "--at": seconds / length }) as CSSProperties;

/** The lead, goal by goal. */
function Steps({ goals, length }: { goals: Goal[]; length: number }) {
  const { even, steps } = stepsOf(goals, length);
  const x = (value: number) => (value * 1000).toFixed(1);
  const y = (value: number) => (4 + value * 92).toFixed(1);
  const edge = steps
    .map(
      (step, i) =>
        `${i ? "V" : `M0 ${y(step.y)}`}${i ? y(step.y) : ""}H${x(step.to)}`,
    )
    .join("");
  return (
    <svg
      className="hone-scrim__steps"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {steps.map(
        (step) =>
          step.lead !== 0 && (
            <path
              key={step.from}
              data-lead={step.lead > 0 ? "ours" : "theirs"}
              d={`M${x(step.from)} ${y(even)}V${y(step.y)}H${x(step.to)}V${y(even)}Z`}
            />
          ),
      )}
      <path className="hone-scrim__even" d={`M0 ${y(even)}H1000`} />
      <path className="hone-scrim__edge" d={edge} />
    </svg>
  );
}

function Slats({
  lane,
  seconds,
  length,
}: {
  lane: Lane;
  seconds: number;
  length: number;
}) {
  return (
    <div
      className="hone-scrim__lane"
      data-number={lane.number}
      data-mine={lane.mine ? "" : undefined}
    >
      {lane.shifts.map(({ index, from, to }) => (
        <i
          key={index}
          data-on={seconds >= from && seconds < to ? "" : undefined}
          style={
            {
              ...at(from, length),
              "--wide": (to - from) / length,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Everything that moves with the film. */
function Flag({ seconds, length }: { seconds: number; length: number }) {
  return (
    <span
      className="hone-scrim__flag"
      data-turned={seconds / length > 0.82 ? "" : undefined}
      style={at(seconds, length)}
    >
      <b>{replayClock(seconds)}</b>
    </span>
  );
}

/** The whole scrimmage on one sheet: the score on top, who skated when under it. It is the film's
 * own ruler: a tap goes to a goal or a shift, a finger pulls the film along. */
export function Hour({
  film,
  goals,
  lanes,
  length,
  busy,
}: {
  film: Playhead;
  goals: Goal[];
  /** One for a skater, or everybody's. */
  lanes: Lane[];
  length: number;
  busy: boolean;
}) {
  const seconds = useFilmValue(film, (state) => Math.floor(state.seconds));
  const sheet = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const pull = useRef<{ x: number; moved: boolean; goal?: Goal }>(undefined);
  useEffect(() => {
    const element = sheet.current;
    if (!element) return;
    return onResize(element, () => setWidth(element.clientWidth));
  }, []);
  const lane = lanes.length === 1 ? lanes[0] : undefined;
  const goal = goalAt(goals, seconds);
  const shift = lane && shiftAt(lane.shifts, seconds);
  // A score keeps its whole width with large text, as far as the hour has room.
  const tab = width
    ? Math.min(
        (width < 560 ? 33 : 42) *
          (Number.parseFloat(
            getComputedStyle(document.documentElement).fontSize,
          ) / 16 || 1),
        width / Math.max(1, goals.length),
      )
    : 33;
  const tabs = width
    ? spread(
        goals.map((g) => (g.at / length) * width),
        tab,
        width,
      )
    : goals.map(() => 0);

  const secondsAt = (x: number) => {
    const box = sheet.current?.getBoundingClientRect();
    if (!box?.width) return 0;
    return Math.max(0, Math.min(1, (x - box.left) / box.width)) * length;
  };
  function move(event: PointerEvent) {
    const held = pull.current;
    if (!held) return;
    if (!held.moved && Math.abs(event.clientX - held.x) < 5) return;
    held.moved = true;
    film.scrub(secondsAt(event.clientX));
  }
  function release(event: PointerEvent) {
    const held = pull.current;
    pull.current = undefined;
    if (!held) return;
    if (held.moved) return film.drop();
    const box = sheet.current?.getBoundingClientRect();
    if (!box) return;
    // A finger is wider than a shift: the nearest one within reach is meant.
    const x = event.clientX - box.left;
    const near = (place: number) => Math.abs(place - x);
    const spot = secondsAt(event.clientX);
    const px = box.width / length;
    const close = lane?.shifts
      .map((s) => ({
        s,
        far:
          spot >= s.from && spot < s.to
            ? 0
            : Math.min(near(s.from * px), near(s.to * px)),
      }))
      .sort((a, b) => a.far - b.far)[0];
    film.seek(
      held.goal
        ? held.goal.from
        : close && close.far < 14
          ? close.s.from
          : spot,
    );
    feel("tick", sheet.current ?? undefined);
  }
  function key(event: KeyboardEvent) {
    // Alt, Control and Command with an arrow are the browser's.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const stops = stopsOf(goals, lane?.shifts ?? []);
    const next = {
      ArrowRight: seconds + 5,
      ArrowUp: seconds + 5,
      ArrowLeft: seconds - 5,
      ArrowDown: seconds - 5,
      PageUp: stops.find((stop) => stop > seconds) ?? length,
      PageDown: stops.findLast((stop) => stop < seconds) ?? 0,
      Home: 0,
      End: length,
    }[event.key];
    if (event.key === " ") film.toggle();
    else if (next === undefined) return;
    else film.seek(next);
    event.preventDefault();
  }

  return (
    <div className="hone-scrim__hour" data-many={lane ? undefined : ""}>
      <div className="hone-scrim__ice">
        <div
          ref={sheet}
          className="hone-scrim__sheet"
          role="slider"
          tabIndex={busy ? -1 : 0}
          aria-label="Scrimmage"
          aria-disabled={busy || undefined}
          aria-valuemin={0}
          aria-valuemax={length}
          aria-valuenow={seconds}
          aria-valuetext={[
            replayClock(seconds),
            goal ? `Goal, ${goal.title}` : scoreAt(goals, seconds),
            shift && `Shift ${shift.index + 1}`,
          ]
            .filter(Boolean)
            .join(", ")}
          onKeyDown={busy ? undefined : key}
          onPointerDown={(event) => {
            if (busy || event.button) return;
            const tab = (event.target as Element).closest<HTMLElement>(
              "[data-goal]",
            );
            pull.current = {
              x: event.clientX,
              moved: false,
              goal: tab ? goals[Number(tab.dataset.goal)] : undefined,
            };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={() => {
            if (pull.current?.moved) film.cancel();
            pull.current = undefined;
          }}
        >
          <div className="hone-scrim__tabs">
            {goals.map((g, i) => (
              <span
                key={g.title}
                data-goal={i}
                data-ours={g.forTeam ? "" : undefined}
                data-on={g === goal ? "" : undefined}
                style={{ insetInlineStart: tabs[i], inlineSize: tab - 3 }}
              >
                <b>{g.title}</b>
              </span>
            ))}
          </div>
          <Steps goals={goals} length={length} />
          <div className="hone-scrim__lanes">
            {goals.map((g) => (
              <span
                key={g.title}
                className="hone-scrim__fall"
                data-lamp={
                  lane && g.onIce?.includes(lane.number) ? "" : undefined
                }
                style={at(g.at, length)}
              />
            ))}
            {lanes.map((l) => (
              <Slats
                key={l.number}
                lane={l}
                seconds={seconds}
                length={length}
              />
            ))}
          </div>
          <div className="hone-scrim__teeth" aria-hidden="true">
            {Array.from(
              { length: Math.floor(length / 1200) + 1 },
              (_, i) => i * 1200,
            ).map((tooth) => (
              <span
                key={tooth}
                data-end={length - tooth < 120 ? "" : undefined}
                data-under={
                  Math.abs(tooth - seconds) / length < 0.13 ? "" : undefined
                }
                style={at(tooth, length)}
              >
                {replayClock(tooth)}
              </span>
            ))}
          </div>
          <Flag seconds={seconds} length={length} />
        </div>
        <i className="hone-scrim__ring" aria-hidden="true" />
      </div>
    </div>
  );
}
