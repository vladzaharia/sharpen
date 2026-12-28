import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { Point, Shape } from "../../../../src/team/coaching/clip-drawing";
import {
  freeFoot,
  fromAbove,
  outline,
  paintDrawing,
  type Sheet,
} from "./drawing";
import type { Eye } from "./eye";

export type Colors = { mark: string; edge: string };

/** Yellow with a dark edge, on every picture and under every theme. */
export function colorsOf(element: Element): Colors {
  const style = getComputedStyle(element);
  return {
    mark: style.getPropertyValue("--film-mark").trim(),
    edge: style.getPropertyValue("--film-mark-edge").trim(),
  };
}

/** The drawing over whichever picture stands, on its places of the ice. */
export function Ink({
  eye,
  shapes,
  drawn,
  more,
  again,
}: {
  eye: Eye;
  /** A function is asked with every painting: the hand moves between two. */
  shapes: Shape[] | (() => Shape[]);
  /** How much of each is there. */
  drawn?: (index: number) => number;
  /** What else goes on it, from the corner of the picture. */
  more?: (ctx: CanvasRenderingContext2D, colors: Colors) => void;
  /** Paints it once more, for what changes between two pictures. */
  again?: RefObject<() => void>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paint = useRef(() => {});
  paint.current = () => {
    const to = canvas.current;
    const ctx = to?.getContext("2d");
    if (!to || !ctx) return;
    const dense = Math.min(3, devicePixelRatio || 1);
    const [w, h] = [to.clientWidth, to.clientHeight].map((n) =>
      Math.round(n * dense),
    ) as [number, number];
    if (to.width !== w || to.height !== h) {
      to.width = w;
      to.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const look = eye.get();
    if (!look) return;
    const colors = colorsOf(to);
    ctx.setTransform(dense, 0, 0, dense, look.x * dense, look.y * dense);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, look.view.width, look.view.height);
    ctx.clip();
    paintDrawing(
      ctx,
      typeof shapes === "function" ? shapes() : shapes,
      look.view,
      colors,
      drawn,
    );
    more?.(ctx, colors);
    ctx.restore();
  };
  if (again) again.current = () => paint.current();
  useEffect(() => eye.hear(() => paint.current()), [eye]);
  // With every shape that changes, whatever the picture does.
  useEffect(() => paint.current());
  return <canvas ref={canvas} className="hone-draw__ink" aria-hidden />;
}

/** Whose drawing it is, in the corner at the foot that the drawing leaves free. */
export function Flag({
  eye,
  shapes,
  children,
}: {
  eye: Eye;
  shapes: Shape[];
  children: ReactNode;
}) {
  const flag = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const look = eye.get();
      const it = flag.current;
      const box = it?.offsetParent;
      if (!look || !it || !box) return;
      const [width, height] = [it.offsetWidth, it.offsetHeight];
      const over = box.clientWidth - width;
      const near =
        it.dataset.foot === "left" ? it.offsetLeft : over - it.offsetLeft;
      const y = it.offsetTop - look.y;
      it.dataset.foot = freeFoot(shapes, look.view, {
        left: { x: near - look.x, y, width, height },
        right: { x: over - near - look.x, y, width, height },
      });
    };
    place();
    return eye.hear(place);
  }, [eye, shapes]);
  return (
    <p ref={flag} className="hone-draw__plate" data-foot="right">
      {children}
    </p>
  );
}

/** The same drawing in a small rink: paths, in feet from its upper corner. */
export function InkPaths({ shapes, rink }: { shapes: Shape[]; rink: Sheet }) {
  const scale = 1.85;
  const view = fromAbove(
    {
      cx: rink.length / 2,
      cy: rink.width / 2,
      scale,
      width: rink.length * scale,
      height: rink.width * scale,
    },
    rink,
  );
  return shapes.map((shape, i) => (
    <path
      // biome-ignore lint/suspicious/noArrayIndexKey: a drawing's shapes have only their order
      key={i}
      className="hone-draw__small"
      d={`M${outline(shape, view)
        .map(
          ([x, y]: Point) => `${x.toFixed(1)} ${(rink.width - y).toFixed(1)}`,
        )
        .join("L")}Z`}
    />
  ));
}
