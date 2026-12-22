import { useEffect, useRef, useState } from "react";
import { atEvent } from "./game-log";
import { type Jump, replayClock, type Window } from "./timeline";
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
  entries,
  passed,
  seek,
  hold,
  disabled,
}: {
  range: Window;
  now: number;
  entries: readonly Jump[];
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
  return (
    <div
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
          return (
            <span
              key={key}
              style={{
                left: `${part(key * slot) * 100}%`,
                width: `${(slot / span) * 100}%`,
              }}
            >
              {picture && <Frame picture={picture} />}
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
