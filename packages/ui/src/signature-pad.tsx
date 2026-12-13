import {
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { Segmented } from "./choices.js";
import { TextField } from "./input-fields.js";
import { useFormReset } from "./input-state.js";

export type SignatureValue =
  | { kind: "drawing"; png: string }
  | { kind: "text"; text: string };

type Point = { x: number; y: number };
type Stroke = Point[];
type Drawing = { id: number; stroke: Stroke };

// Keep normalized points, never a stretched bitmap, across layout and DPI changes.
function draw(canvas: HTMLCanvasElement, strokes: Stroke[], active?: Stroke) {
  const { width, height } = canvas;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "#14171a";
  context.lineCap = context.lineJoin = "round";
  context.lineWidth = width / 180;
  for (const stroke of active ? [...strokes, active] : strokes) {
    const first = stroke[0];
    if (!first) continue;
    context.beginPath();
    // A zero-length path with two coincident points paints no end cap.
    // Render a tap explicitly so punctuation and dotted letters survive.
    if (stroke.every((point) => point.x === first.x && point.y === first.y)) {
      context.fillStyle = context.strokeStyle;
      context.arc(
        first.x * width,
        first.y * height,
        Math.max(1, context.lineWidth / 2),
        0,
        Math.PI * 2,
      );
      context.fill();
      continue;
    }
    context.moveTo(first.x * width, first.y * height);
    for (const point of stroke)
      context.lineTo(point.x * width, point.y * height);
    context.stroke();
  }
}

function point(event: PointerEvent<HTMLCanvasElement>): Point {
  const { left, top, width, height } =
    event.currentTarget.getBoundingClientRect();
  return {
    x: (event.clientX - left) / width,
    y: (event.clientY - top) / height,
  };
}

export function SignaturePad({
  label,
  name,
  disabled,
  actions,
  onValueChange,
}: {
  label: string;
  name?: string;
  disabled?: boolean;
  actions?: ReactNode;
  onValueChange?: (value: SignatureValue | null) => void;
}) {
  const root = useRef<HTMLFieldSetElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const active = useRef<Drawing | null>(null);
  const [typed, setTyped] = useState(false);
  const [text, setText] = useState("");
  const [png, setPng] = useState("");

  function change(type: boolean, words: string, image: string) {
    setTyped(type);
    setText(words);
    setPng(image);
    onValueChange?.(
      type
        ? words.trim()
          ? { kind: "text", text: words }
          : null
        : image
          ? { kind: "drawing", png: image }
          : null,
    );
  }
  function commit() {
    const node = canvas.current;
    if (!node) return;
    active.current = null;
    draw(node, strokes.current);
    change(
      false,
      text,
      strokes.current.length ? node.toDataURL("image/png") : "",
    );
  }
  function discard(event: PointerEvent<HTMLCanvasElement>) {
    if (active.current?.id !== event.pointerId) return;
    active.current = null;
    draw(event.currentTarget, strokes.current);
  }
  useFormReset(root, () => {
    strokes.current = [];
    active.current = null;
    if (canvas.current) draw(canvas.current, []);
    change(false, "", "");
  });
  useLayoutEffect(() => {
    const surface = canvas.current;
    if (!surface || typed) return;
    function cancel() {
      if (active.current && surface) {
        active.current = null;
        draw(surface, strokes.current);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    let resolution: MediaQueryList | undefined;
    function resize() {
      if (!surface) return;
      const box = surface.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const ratio = window.devicePixelRatio || 1;
      resolution?.removeEventListener("change", resize);
      resolution = window.matchMedia(`(resolution: ${ratio}dppx)`);
      resolution.addEventListener("change", resize);
      const width = Math.min(4096, Math.round(box.width * ratio));
      const height = Math.round((width * box.height) / box.width);
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
      }
      draw(surface, strokes.current, active.current?.stroke);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(surface);
    resize();
    if (!disabled) window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey);
    return () => {
      cancel();
      observer.disconnect();
      resolution?.removeEventListener("change", resize);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey);
    };
  }, [typed, disabled]);

  return (
    <fieldset className="ui-signature" ref={root} disabled={disabled}>
      <Segmented
        label={label}
        value={typed ? "type" : "draw"}
        options={[
          { value: "draw", label: "Draw" },
          { value: "type", label: "Type" },
        ]}
        onValueChange={(value) => change(value === "type", text, png)}
      />
      {typed ? (
        <TextField
          label={label}
          hideLabel
          name={name}
          value={text}
          autoComplete="off"
          onChange={(event) => change(true, event.target.value, png)}
        />
      ) : (
        <>
          <canvas
            ref={canvas}
            role="img"
            aria-label={label}
            onPointerDown={(event) => {
              if (
                !event.isPrimary ||
                event.button !== 0 ||
                root.current?.matches(":disabled")
              )
                return;
              const node = event.currentTarget;
              node.setPointerCapture(event.pointerId);
              active.current = { id: event.pointerId, stroke: [point(event)] };
              draw(node, strokes.current, active.current.stroke);
            }}
            onPointerMove={(event) => {
              if (active.current?.id !== event.pointerId) return;
              active.current.stroke.push(point(event));
              draw(event.currentTarget, strokes.current, active.current.stroke);
            }}
            onPointerCancel={discard}
            onLostPointerCapture={discard}
            onPointerUp={(event) => {
              if (active.current?.id !== event.pointerId) return;
              active.current.stroke.push(point(event));
              if (!root.current?.matches(":disabled"))
                strokes.current.push(active.current.stroke);
              commit();
            }}
          />
          <input type="hidden" name={name} value={png} />
        </>
      )}
      <div className="actions">
        {!typed && (
          <Button
            aria-disabled={!png}
            onClick={() => {
              if (!png) return;
              strokes.current.pop();
              commit();
            }}
          >
            Undo
          </Button>
        )}
        <Button
          aria-disabled={typed ? !text : !png}
          onClick={() => {
            if (typed) {
              if (text) change(true, "", png);
            } else if (png) {
              strokes.current = [];
              commit();
            }
          }}
        >
          Clear
        </Button>
        {actions}
      </div>
    </fieldset>
  );
}
