import { useLayoutEffect, useRef, useState } from "react";
import { Failure } from "./feedback.js";
import { Slider } from "./input-fields.js";
import { Image, type ImageAsset } from "./media-image.js";

type Comparison = {
  before: ImageAsset;
  after: ImageAsset;
  label: string;
  value: number;
  onValueChange: (value: number) => void;
};

/** One physical split from left to right. The native range provides keyboard
 * and single-tap access alongside the optional drag on the image. */
export function ImageCompare(props: Comparison) {
  return <Pair key={`${props.before.src} ${props.after.src}`} {...props} />;
}

function Pair({ before, after, label, value, onValueChange }: Comparison) {
  const drag = useRef<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const retrying = useRef(false);
  const [failed, setFailed] = useState(!before.src || !after.src);
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    // An image may already have failed before the page hydrated.
    if (
      !failed &&
      [...root.querySelectorAll("img")].some(
        (img) => img.complete && !img.naturalWidth,
      )
    ) {
      setFailed(true);
      return;
    }
    if (retrying.current) {
      retrying.current = false;
      root.querySelector<HTMLElement>("input, button")?.focus();
    }
  }, [failed]);

  function unavailable() {
    if (container.current?.matches(":focus-within")) retrying.current = true;
    drag.current = null;
    setFailed(true);
  }

  // Never layer the descriptions on top of one another, or offer a slider
  // which has no second image to reveal.
  if (failed)
    return (
      <section className="ui-image-compare" ref={container} aria-label={label}>
        <Failure
          error={new Error("Comparison unavailable.")}
          retry={
            before.src && after.src
              ? () => {
                  retrying.current = true;
                  setFailed(false);
                }
              : undefined
          }
        />
        {before.alt && <p>{before.alt}</p>}
        {after.alt && after.alt !== before.alt && <p>{after.alt}</p>}
      </section>
    );
  const split = Math.max(0, Math.min(100, value));
  function slide(container: Element, x: number) {
    const { left, width } = container.getBoundingClientRect();
    if (width)
      onValueChange(
        Math.round(Math.max(0, Math.min(1, (x - left) / width)) * 100),
      );
  }
  return (
    <div className="ui-image-compare" ref={container}>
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
        <Image {...after} fit="cover" onError={unavailable} />
        <div style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
          <Image {...before} fit="cover" onError={unavailable} />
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
