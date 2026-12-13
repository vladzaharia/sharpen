import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./buttons.js";
import { Failure } from "./feedback.js";
import { Slider } from "./input-fields.js";
import type { ImageAsset } from "./media-image.js";

type CropProps = {
  image: ImageAsset;
  width: number;
  height: number;
  onCrop: (png: string) => void;
};

const center = { x: 50, y: 50, zoom: 100 };
const clamp = (n: number) => Math.round(Math.max(0, Math.min(100, n)));
const percent = (n: number) => `${n}%`;

/** Reset the viewport when the source changes. The caller keeps the result
 * until another crop is explicitly applied. */
export function ImageCropper(props: CropProps) {
  return <Viewport key={props.image.src} {...props} />;
}

function Viewport({ image, width, height, onCrop }: CropProps) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 4096
  )
    throw new RangeError("Use dimensions from 1 to 4096 pixels.");
  const source = useRef<HTMLImageElement>(null);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [view, setView] = useState(center);
  const [error, setError] = useState<Error>();
  useLayoutEffect(() => {
    const node = source.current;
    if (!node?.complete) return;
    if (node.naturalWidth)
      setSize({ width: node.naturalWidth, height: node.naturalHeight });
    else setError(new Error("Image unavailable."));
  }, []);
  const natural = size ?? image;
  // The same source rectangle drives the visible preview and the PNG.
  const sw =
    (Math.min(natural.width, (natural.height * width) / height) * 100) /
    view.zoom;
  const sh = (sw * height) / width;
  const spanX = Math.max(0, natural.width - sw);
  const spanY = Math.max(0, natural.height - sh);
  const left = (spanX * view.x) / 100;
  const top = (spanY * view.y) / 100;
  function apply() {
    const node = source.current;
    if (!node || !size) return;
    let png: string;
    try {
      const canvas = node.ownerDocument.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error();
      ctx.drawImage(node, left, top, sw, sh, 0, 0, width, height);
      png = canvas.toDataURL("image/png");
      if (!png.startsWith("data:image/png;")) throw new Error();
    } catch {
      setError(new Error("Could not crop this image."));
      return;
    }
    setError(undefined);
    onCrop(png);
  }

  return (
    <div className="ui-crop">
      <div
        className="ui-crop-stage"
        style={{ aspectRatio: `${width} / ${height}` }}
        onPointerDown={(event) => {
          if (
            !event.isPrimary ||
            event.button !== 0 ||
            !size ||
            event.currentTarget.closest("fieldset:disabled")
          )
            return;
          drag.current = {
            id: event.pointerId,
            x: view.x,
            y: view.y,
            left: event.clientX,
            top: event.clientY,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || start.id !== event.pointerId) return;
          const box = event.currentTarget.getBoundingClientRect();
          setView({
            zoom: view.zoom,
            x: spanX
              ? clamp(
                  start.x +
                    ((start.left - event.clientX) * sw * 100) /
                      box.width /
                      spanX,
                )
              : 50,
            y: spanY
              ? clamp(
                  start.y +
                    ((start.top - event.clientY) * sh * 100) /
                      box.height /
                      spanY,
                )
              : 50,
          });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <img
          ref={source}
          src={image.src}
          alt={image.alt}
          draggable={false}
          onLoad={(event) =>
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
          onError={() => {
            setSize(undefined);
            setError(new Error("Image unavailable."));
          }}
          style={{
            width: percent((natural.width * 100) / sw),
            height: percent((natural.height * 100) / sh),
            left: percent((-left * 100) / sw),
            top: percent((-top * 100) / sh),
          }}
        />
      </div>
      <div className="ui-crop-tools">
        <Slider
          label="Zoom"
          min={100}
          max={400}
          step={10}
          value={view.zoom}
          disabled={!size}
          format={percent}
          onChange={(event) =>
            setView({ ...view, zoom: event.target.valueAsNumber })
          }
        />
        <Slider
          label="Horizontal"
          value={view.x}
          disabled={!size || !spanX}
          format={percent}
          onChange={(event) =>
            setView({ ...view, x: event.target.valueAsNumber })
          }
        />
        <Slider
          label="Vertical"
          value={view.y}
          disabled={!size || !spanY}
          format={percent}
          onChange={(event) =>
            setView({ ...view, y: event.target.valueAsNumber })
          }
        />
        {error && <Failure error={error} />}
        <div className="actions">
          <Button onClick={() => setView(center)}>Reset</Button>
          <Button variant="primary" disabled={!size} onClick={apply}>
            Use crop
          </Button>
        </div>
      </div>
    </div>
  );
}
