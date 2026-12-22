import { Slider } from "@base-ui/react/slider";
import { useState } from "react";
import { rulerTicks, tickEvery } from "./ruler-state.js";

/** A value picked on a ruler drawn to scale, by finger, mouse or arrow keys. */
export function Ruler({
  label,
  min,
  max,
  value,
  step = 1,
  ticks = tickEvery(max - min),
  unit,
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
  /** Runs while dragging. */
  onSeek?(value: number): void;
  /** Runs once, when the finger or the key lets go. */
  onCommit?(value: number): void;
  disabled?: boolean;
}) {
  const [dragged, setDragged] = useState<number>();
  const shown = Math.max(min, Math.min(max, dragged ?? value));
  const say = unit ? `${shown} ${unit}` : String(shown);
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
            getAriaValueText={() => say}
          >
            <b
              aria-hidden
              data-end={(shown - min) / (max - min) > 0.72 || undefined}
            >
              {say}
            </b>
          </Slider.Thumb>
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}
