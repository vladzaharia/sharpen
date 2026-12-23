import { Slider } from "@base-ui/react/slider";
import { useState } from "react";
import { rulerTicks, tickEvery } from "./ruler-state.js";

/** Base UI hides the range input in a way nothing can press: it lies over its
 * own flag instead, unseen. Its inline style leaves a style sheet no say. */
function lieOverFlag(input: HTMLInputElement | null) {
  if (input)
    Object.assign(input.style, {
      position: "absolute",
      margin: "0",
      clipPath: "none",
      opacity: "0",
    });
}

/** A value picked on a ruler drawn to scale, by finger, mouse or arrow keys. */
export function Ruler({
  label,
  min,
  max,
  value,
  step = 1,
  ticks = tickEvery(max - min),
  unit,
  say,
  onSeek,
  onCommit,
  disabled,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  step?: number;
  /** The distance between two ticks. Every fifth is long. */
  ticks?: number;
  unit?: string;
  /** Writes the value as it is shown and spoken: "1:32". */
  say?(value: number): string;
  /** Runs while dragging. */
  onSeek?(value: number): void;
  /** Runs once, when the finger or the key lets go. */
  onCommit?(value: number): void;
  disabled?: boolean;
}) {
  const [dragged, setDragged] = useState<number>();
  const shown = Math.max(min, Math.min(max, dragged ?? value));
  const said = say?.(shown) ?? (unit ? `${shown} ${unit}` : String(shown));
  const paths = rulerTicks(min, max, ticks);
  return (
    <Slider.Root
      className="ui-ruler"
      min={min}
      max={max}
      step={step}
      largeStep={step * 5}
      value={shown}
      disabled={disabled}
      thumbAlignment="center"
      onValueChange={(next) => {
        setDragged(next as number);
        onSeek?.(next as number);
      }}
      onValueCommitted={(next) => {
        setDragged(undefined);
        onCommit?.(next as number);
      }}
    >
      <Slider.Control className="ui-ruler__strip">
        <Slider.Track className="ui-ruler__track">
          <svg aria-hidden viewBox="0 0 1000 58" preserveAspectRatio="none">
            <path d={paths.short} />
            <path className="ui-ruler__long" d={paths.long} />
          </svg>
          <Slider.Thumb
            className="ui-ruler__flag"
            aria-label={label}
            inputRef={lieOverFlag}
            getAriaValueText={() => said}
          >
            <b
              aria-hidden
              data-end={(shown - min) / (max - min) > 0.72 || undefined}
            >
              {said}
            </b>
          </Slider.Thumb>
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}
