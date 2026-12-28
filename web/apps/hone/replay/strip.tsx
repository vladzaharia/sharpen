import { useEffect, useRef, useState } from "react";
import { useStills } from "../film/stills";
import { clockSlider } from "./clock-slider";
import { net } from "./game-line";
import { atEvent, type Log, shiftWindow } from "./game-log";
import type { Segment } from "./paired";
import { stillName } from "./still-name";
import { replayClock, type Window } from "./timeline";
import type { Desk } from "./use-desk";
import { useDrag } from "./use-drag";
import { gaps, isMoment, stripWindow } from "./way";

const slot = 3;

/** The pictures that have passed, one for every three seconds. They are kept
 * in memory for as long as the page is open. */
export class Passed {
  readonly pictures = new Map<number, HTMLCanvasElement>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  take(source: HTMLCanvasElement | null | undefined, seconds: number) {
    const key = Math.floor(seconds / slot);
    // Before its first picture the canvas is a few points wide.
    if (!source || source.width < 100 || this.pictures.has(key)) return;
    const picture = document.createElement("canvas");
    picture.width = 176;
    picture.height = 100;
    const scale = Math.max(176 / source.width, 100 / source.height);
    const width = source.width * scale;
    const height = source.height * scale;
    picture
      .getContext("2d")
      ?.drawImage(source, (176 - width) / 2, (100 - height) / 2, width, height);
    this.pictures.set(key, picture);
    const oldest = this.pictures.keys().next();
    if (this.pictures.size > 160 && !oldest.done)
      this.pictures.delete(oldest.value);
    for (const listener of this.listeners) listener();
  }
}

export function Frame({ picture }: { picture: HTMLCanvasElement }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    canvas.current?.getContext("2d")?.drawImage(picture, 0, 0);
  }, [picture]);
  return <canvas ref={canvas} width={176} height={100} />;
}

/** What a clip inside another page shows on its strip, which is its time line. */
type ClipLine = {
  spans: readonly Window[];
  controls: Log["controls"];
  cuts: readonly Segment[];
  sightings: readonly number[];
};

/** The film right under the picture. A finger pulls the playhead. */
export function FilmStrip({
  range,
  now,
  id,
  log: { entries, shifts },
  highlights,
  more,
  passed,
  seek,
  hold,
  disabled,
  clip,
  again,
  marks = [],
}: {
  range: Window;
  now: number;
  /** What is played once more, slowly. */
  again?: Window;
  /** Where something is drawn for the reader. */
  marks?: readonly number[];
  /** The recording, and what is known to have happened in it. */
  id: string;
  log: Pick<Log, "entries" | "shifts">;
  highlights: Desk["highlights"];
  /** Pictures that are read anyway, by their second. */
  more?: Partial<Record<number, string>>;
  passed: Passed;
  seek(seconds: number): void;
  /** The film rests while somebody pulls. The answer lets it go on. */
  hold(): () => void;
  disabled?: boolean;
  clip?: ClipLine;
}) {
  const [, redraw] = useState(0);
  useEffect(() => passed.subscribe(() => redraw((n) => n + 1)), [passed]);
  // A clip is on its strip from end to end, a game only around the playhead.
  const sight = clip ? range : stripWindow(range, now);
  // The window stays where it was as long as a finger is down.
  const held = useRef<Window | undefined>(undefined);
  const drag = useDrag({
    disabled,
    hold: () => {
      held.current = sight;
      const release = hold();
      return () => {
        held.current = undefined;
        release();
      };
    },
    seek: (part) => {
      const { start, end } = held.current ?? range;
      seek(start + part * (end - start));
    },
  });
  const { start, end } =
    drag.at !== undefined && held.current ? held.current : sight;
  const span = end - start || 1;
  const part = (seconds: number) => (seconds - start) / span;
  const at = drag.at ?? Math.max(0, Math.min(1, part(now)));
  // A long clip has one picture for several slots.
  const pace = clip ? Math.max(1, Math.ceil(span / slot / 16)) : 1;
  const opens = Math.floor(start / slot);
  const slots = Array.from(
    { length: Math.ceil((Math.ceil(end / slot) - opens) / pace) },
    (_, i) => opens + i * pace,
  );
  // Where the film has not passed yet stand the pictures that there are of
  // what happened. Only those in sight are asked for.
  const names: Partial<Record<number, string>> = {};
  for (const entry of entries) {
    const key = Math.floor(atEvent(entry) / slot);
    if (key < (slots[0] ?? 0) || key > (slots.at(-1) ?? 0)) continue;
    names[key] ??= stillName(entry, id, highlights);
  }
  for (const [seconds, name] of Object.entries(more ?? {}))
    names[Math.floor(Number(seconds) / slot)] ??= name;
  for (const key of slots) if (passed.pictures.has(key)) delete names[key];
  const { near, pictures } = useStills(names);
  const skated = shifts.flatMap((shift) => shiftWindow(shift, end) ?? []);
  return (
    <div
      ref={near}
      className="hone-keys__tape"
      style={{ "--now": at } as React.CSSProperties}
      data-off={disabled || undefined}
    >
      <div
        className="hone-keys__tape-film"
        ref={drag.ref}
        onPointerDown={drag.onPointerDown}
        {...(clip &&
          clockSlider({
            name: "Game clock",
            range,
            now,
            spans: clip.spans,
            controls: clip.controls,
            seek,
            disabled,
          }))}
      >
        {slots.map((key) => {
          const picture = passed.pictures.get(key);
          const still = pictures[key];
          const middle = (key + pace / 2) * slot;
          return (
            <span
              key={key}
              data-bare={picture || still ? undefined : true}
              data-skated={
                skated.some((s) => s.start <= middle && middle < s.end) ||
                undefined
              }
              style={{
                left: `${part(key * slot) * 100}%`,
                width: `${((slot * pace) / span) * 100}%`,
              }}
            >
              {picture ? (
                <Frame picture={picture} />
              ) : (
                still && <img src={still} alt="" />
              )}
            </span>
          );
        })}
        {gaps(clip?.spans ?? []).map((gap) => (
          <i
            key={gap.start}
            className="hone-keys__tape-gap"
            style={{
              left: `${part(gap.start) * 100}%`,
              width: `${((gap.end - gap.start) / span) * 100}%`,
            }}
          />
        ))}
        <i className="hone-keys__tape-ahead" />
        {clip?.sightings
          .filter((seen) => seen >= start && seen <= end)
          .map((seen) => (
            <i
              key={seen}
              className="hone-keys__tape-seen"
              style={{ left: `${part(seen) * 100}%` }}
            />
          ))}
        {entries
          .filter(
            (entry) =>
              isMoment(entry) &&
              atEvent(entry) >= start &&
              atEvent(entry) <= end,
          )
          .map((entry) => (
            <i
              key={`${atEvent(entry)} ${entry.name}`}
              className="hone-keys__tape-mark"
              data-mine={
                entry.moment || (entry.goal && entry.forTeam) || undefined
              }
              data-tall={entry.goal || undefined}
              style={{ left: `${part(atEvent(entry)) * 100}%` }}
            />
          ))}
        {clip?.cuts
          .filter((cut) => cut.start >= start && cut.start <= end)
          .map((cut) => (
            <i
              key={cut.start}
              className="hone-keys__tape-net"
              style={{ "--p": part(cut.start) } as React.CSSProperties}
            >
              {net}
            </i>
          ))}
        {again && (
          <i
            className="hone-keys__tape-again"
            style={{
              left: `${part(again.start) * 100}%`,
              width: `${((again.end - again.start) / span) * 100}%`,
            }}
          />
        )}
        {marks.map((at) => (
          <i
            key={at}
            className="hone-keys__tape-drawing"
            style={{ left: `${part(at) * 100}%` }}
          />
        ))}
        <i className="hone-keys__tape-at" />
      </div>
      {drag.at !== undefined && (
        <output className="hone-keys__tape-say">
          {replayClock(start + drag.at * span)}
        </output>
      )}
    </div>
  );
}
