import { useRef } from "react";
import { Slider } from "./input-fields.js";
import { Image, type ImageAsset } from "./media-image.js";

/** One physical split from left to right. The native range provides keyboard
 * and single-tap access alongside the optional drag on the image. */
export function ImageCompare({
  before,
  after,
  label,
  value,
  onValueChange,
}: {
  before: ImageAsset;
  after: ImageAsset;
  label: string;
  value: number;
  onValueChange: (value: number) => void;
}) {
  const drag = useRef<number | null>(null);
  const split = Math.max(0, Math.min(100, value));
  function slide(container: Element, x: number) {
    const { left, width } = container.getBoundingClientRect();
    if (width)
      onValueChange(
        Math.round(Math.max(0, Math.min(1, (x - left) / width)) * 100),
      );
  }
  return (
    <div className="ui-image-compare">
      <div
        className="ui-compare-images"
        style={{ aspectRatio: `${before.width} / ${before.height}` }}
        onPointerDown={(event) => {
          if (
            !event.isPrimary ||
            event.button !== 0 ||
            event.currentTarget.closest("fieldset:disabled")
          )
            return;
          drag.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (drag.current === event.pointerId)
            slide(event.currentTarget, event.clientX);
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerUp={(event) => {
          if (drag.current === event.pointerId)
            slide(event.currentTarget, event.clientX);
          drag.current = null;
        }}
      >
        <Image {...after} fit="cover" />
        <div style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
          <Image {...before} fit="cover" />
        </div>
        <span aria-hidden style={{ left: `${split}%` }} />
      </div>
      <Slider
        label={label}
        min={0}
        max={100}
        value={split}
        format={(percent) => `${percent}%`}
        onChange={(event) => onValueChange(event.target.valueAsNumber)}
      />
    </div>
  );
}
