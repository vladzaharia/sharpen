import { useEffect, useRef, useState } from "react";
import { useStills } from "../film/stills";
import { atEvent, type Log, shiftWindow } from "./game-log";
import { stillName } from "./still-name";
import { replayClock, type Window } from "./timeline";
import type { Desk } from "./use-desk";
import { useDrag } from "./use-drag";
import { stripWindow } from "./way";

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
}: {
  range: Window;
  now: number;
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
}) {
  const [, redraw] = useState(0);
  useEffect(() => passed.subscribe(() => redraw((n) => n + 1)), [passed]);
  // The window stays where it was as long as a finger is down.
  const held = useRef<Window | undefined>(undefined);
  const drag = useDrag({
    disabled,
    hold: () => {
      held.current = stripWindow(range, now);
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
    drag.at !== undefined && held.current
      ? held.current
      : stripWindow(range, now);
  const span = end - start || 1;
  const part = (seconds: number) => (seconds - start) / span;
  const at = drag.at ?? Math.max(0, Math.min(1, part(now)));
  const slots = Array.from(
    { length: Math.ceil(end / slot) - Math.floor(start / slot) },
    (_, i) => Math.floor(start / slot) + i,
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
      >
        {slots.map((key) => {
          const picture = passed.pictures.get(key);
          const still = pictures[key];
          const middle = (key + 0.5) * slot;
          return (
            <span
              key={key}
              data-line={
                picture || still ? undefined : ["blue", "red", "blue"][key % 3]
              }
              data-skated={
                skated.some((s) => s.start <= middle && middle < s.end) ||
                undefined
              }
              style={{
                left: `${part(key * slot) * 100}%`,
                width: `${(slot / span) * 100}%`,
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
        <i className="hone-keys__tape-ahead" />
        {entries
          .filter(
            (entry) =>
              entry.shift === undefined &&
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
