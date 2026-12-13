import { useLayoutEffect, useRef, useState } from "react";
import { Slider } from "./input-fields.js";
import { Modal } from "./layers.js";
import { Image, type ImageAsset } from "./media-image.js";

/** Keep the same point under the center of the viewer on each zoom change.
 * The scroll area supports trackpads, touch panning and keyboard scrolling. */
export function ImageZoom({
  title,
  image,
  onClose,
}: {
  title: string;
  image: ImageAsset;
  onClose: () => void;
}) {
  const area = useRef<HTMLElement>(null);
  const center = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const [zoom, setZoom] = useState(100);
  useLayoutEffect(() => {
    const element = area.current;
    const point = center.current;
    if (!element || point?.zoom !== zoom) return;
    element.scrollLeft =
      point.x * element.scrollWidth - element.clientWidth / 2;
    element.scrollTop =
      point.y * element.scrollHeight - element.clientHeight / 2;
    center.current = null;
  }, [zoom]);
  return (
    <Modal wide title={title} onClose={onClose}>
      <div className="stack">
        <Slider
          label="Zoom"
          min={100}
          max={400}
          step={25}
          value={zoom}
          format={(value) => `${value}%`}
          onChange={(event) => {
            const element = area.current;
            if (element)
              center.current = {
                zoom: event.target.valueAsNumber,
                x:
                  (element.scrollLeft + element.clientWidth / 2) /
                  element.scrollWidth,
                y:
                  (element.scrollTop + element.clientHeight / 2) /
                  element.scrollHeight,
              };
            setZoom(event.target.valueAsNumber);
          }}
        />
        <section
          className="ui-zoom-window"
          ref={area}
          aria-label="Image detail"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users pan a scrollable image with arrows and Page keys.
          tabIndex={0}
          dir="ltr"
          onKeyDown={(event) => {
            if (
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey
            )
              return;
            const pane = event.currentTarget;
            // WebKit doesn't consistently pan a focused horizontal scroller with arrows.
            const x =
              event.key === "ArrowLeft"
                ? -1
                : event.key === "ArrowRight"
                  ? 1
                  : 0;
            const y =
              event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
            if (
              (x && pane.scrollWidth > pane.clientWidth) ||
              (y && pane.scrollHeight > pane.clientHeight)
            ) {
              event.preventDefault();
              pane.scrollBy({ left: x * 40, top: y * 40, behavior: "instant" });
            }
          }}
        >
          <div style={{ width: `${zoom}%` }}>
            <Image {...image} loading="eager" />
          </div>
        </section>
      </div>
    </Modal>
  );
}
