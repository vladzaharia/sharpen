import { Expand, Minus, Plus, Scan } from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconButton, Modal } from "../../ui";
import {
  type Drawing,
  type Layout,
  media,
  type Pin,
  type Trace,
} from "./model";
import { pinIcons } from "./symbols";

type MapProps = {
  title: string;
  drawing: Layout<Drawing>;
  controls: ReactNode;
  active: string;
  sheet?: string;
  aerial?: string;
  path?: Trace;
  narrowPath?: Trace;
  onPick: (id: string) => void;
  label: (pin: Pin) => string;
  caption?: ReactNode;
};

const routeColor = "var(--map-route)";
function Streets({ drawing }: { drawing: Drawing }) {
  const geo = drawing.streets;
  if (!geo) return null;
  const {
    base,
    scale,
    outline,
    center: [x, y],
    names,
  } = geo;
  const ruler = scale < 1 ? 100 : scale > 2 ? 40 : 50;
  return (
    <>
      <g transform={`translate(${x} ${y}) scale(${scale})`}>
        <image
          x="-1100"
          y="-1100"
          width="2200"
          height="2200"
          href={media(base)}
        />
        <path
          d={outline}
          stroke={routeColor}
          strokeWidth={3 / scale}
          fill="#265e6c"
        />
      </g>
      {names.map(([x, y, angle, name]) => (
        <text
          key={`${x}-${y}`}
          textAnchor="middle"
          dominantBaseline="central"
          transform={`translate(${x} ${y}) rotate(${angle})`}
          stroke="#253138"
          fill="#e4eef2"
          strokeWidth="5"
          paintOrder="stroke"
          fontSize={drawing.width === 604 ? 22 : 18}
          fontWeight={620}
        >
          {name}
        </text>
      ))}
      <g transform={`translate(25 ${drawing.height - 29})`}>
        <rect
          x="-12"
          y="-35"
          width={ruler * scale + 24}
          height="54"
          rx="6"
          fill="#131b20e8"
        />
        <path
          d={`M0 -6V2H${ruler * scale}V-6`}
          fill="none"
          stroke="#e9f3f7"
          strokeWidth="2.3"
        />
        <text
          x={(ruler * scale) / 2}
          y="-12"
          fontSize="19"
          textAnchor="middle"
          fill="#e9f3f7"
        >
          {ruler} m
        </text>
      </g>
    </>
  );
}

export function Route({
  drawing,
  trace,
  active,
}: {
  drawing: Drawing;
  trace?: Trace;
  active: string;
}) {
  const id = useId().replace(/:/g, "");
  const marker = `url(#${id})`;
  return (
    <svg
      className="rg-map-layer"
      aria-hidden="true"
      viewBox={`0 0 ${drawing.width} ${drawing.height}`}
    >
      <Streets drawing={drawing} />
      <defs>
        <marker
          id={id}
          markerUnits="userSpaceOnUse"
          markerWidth={24}
          markerHeight={24}
          refX={12}
          refY={12}
        >
          <circle
            cx="12"
            cy="12"
            r="10"
            fill={routeColor}
            stroke="#102328"
            strokeWidth={3}
          />
          <circle cx="12" cy="12" r="4" fill="#102328" />
        </marker>
      </defs>
      <g
        transform={drawing.transform}
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {typeof trace === "string" ? (
          <>
            <path d={trace} stroke="#102328" strokeWidth={10} />
            <path
              d={trace}
              stroke={routeColor}
              strokeWidth={5.5}
              strokeDasharray="5 10"
              markerStart={marker}
              markerEnd={marker}
            />
          </>
        ) : (
          trace && (
            <circle
              cx={trace[0]}
              cy={trace[1]}
              r="8"
              fill="#102328"
              stroke={routeColor}
              strokeWidth="4"
            />
          )
        )}
      </g>
      {drawing.pins.map(({ id: key, to, x, y }) => {
        if (!to) return null;
        const color =
          active === key || !key.startsWith("@") ? routeColor : "#e5f0f4";
        const line = `M${to[0]} ${to[1]}L${x} ${y}`;
        return (
          <g key={key}>
            <path d={line} stroke="#101d23" strokeWidth="7" />
            <path d={line} stroke={color} strokeWidth="3" />
            <circle
              cx={to[0]}
              cy={to[1]}
              fill={color}
              r="9"
              stroke="#101e28"
              strokeWidth="4"
            />
          </g>
        );
      })}
    </svg>
  );
}

function PinName({ pin }: { pin: Pin }) {
  const Icon = pin.icon && pinIcons[pin.icon];
  const { text } = pin;
  if (pin.style === "rink") {
    const numbered = /^(\d) (.+)$/.exec(text);
    const separated = /^(.*?) (NHL|200 × 100 ft)$/.exec(text);
    return (
      <span className="rg-ice-name">
        <b>{numbered?.[1] ?? separated?.[1] ?? text}</b>
        {(separated || numbered) && (
          <span>{numbered?.[2] ?? separated?.[2]}</span>
        )}
      </span>
    );
  }
  if (pin.style === "door" && !Icon)
    return (
      <>
        <b>{text.slice(0, 1)}</b>
        <span>{text.slice(2)}</span>
      </>
    );
  if (pin.id === "@9")
    return (
      <span>
        Lot 9<small>Top only</small>
      </span>
    );
  return (
    <>
      {Icon && <Icon aria-hidden="true" />}
      {text && <span>{text}</span>}
    </>
  );
}
const stops = [1, 1.4, 2, 2.8, 4];

function Canvas({ props, expand }: { props: MapProps; expand?: () => void }) {
  const {
    drawing: pair,
    active,
    sheet,
    aerial,
    controls,
    label,
    caption,
    onPick,
  } = props;
  const view = useRef<HTMLDivElement>(null);
  const [narrow, resize] = useState(false);
  const [zoom, setZoom] = useState(0);
  const drawing = narrow ? pair.narrow : pair.wide;
  const trace =
    (narrow ? props.narrowPath : undefined) ?? props.path ?? drawing.path;
  const { width, height } = drawing;
  const aspectRatio = `${width} / ${height}`;
  const pan = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const anchor = useRef<[number, number] | null>(null);

  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const measure = () => resize(el.clientWidth < 565);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function zoomTo(level: number) {
    const el = view.current;
    if (!el) return;
    const current = el.querySelector<HTMLElement>('[aria-pressed="true"]');
    const focus: [number, number] =
      current && zoom === 0
        ? [current.offsetLeft, current.offsetTop]
        : [
            el.scrollLeft + el.clientWidth / 2,
            el.scrollTop + el.clientHeight / 2,
          ];
    anchor.current = [focus[0] / el.scrollWidth, focus[1] / el.scrollHeight];
    setZoom(level);
  }
  useLayoutEffect(() => {
    const el = view.current,
      at = anchor.current;
    if (!el || !at) return;
    const scale = stops[zoom];
    el.scrollTo(
      scale === 1 ? 0 : at[0] * el.scrollWidth - el.clientWidth / 2,
      scale === 1 ? 0 : at[1] * el.scrollHeight - el.clientHeight / 2,
    );
    anchor.current = null;
  }, [zoom]);
  // A search result, a new assignment or an orientation change can put the
  // destination outside a panned map. Keep the zoom and track the new pin.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const pin = drawing.pins.find((p) => p.id === active);
    if (!pin) return;
    el.scrollTo(
      (pin.x / drawing.width) * el.scrollWidth - el.clientWidth / 2,
      (pin.y / drawing.height) * el.scrollHeight - el.clientHeight / 2,
    );
  }, [active, drawing]);
  // Keep native one-finger scrolling and browser zoom available on touch.
  function begin(e: PointerEvent<HTMLDivElement>) {
    pan.current = null;
    if (!zoom || e.button !== 0 || e.pointerType !== "mouse") return;
    const { scrollLeft: left, scrollTop: top } = e.currentTarget;
    pan.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left,
      top,
      moved: false,
    };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const drag = pan.current;
    if (!drag || drag.id !== e.pointerId || !e.buttons) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) e.currentTarget.setPointerCapture(drag.id);
    drag.moved = true;
    e.currentTarget.scrollTo(drag.left - dx, drag.top - dy);
  }
  return (
    <div className="rg-map-frame">
      <div className="rg-tools">
        {controls}
        <div className="rg-zoom">
          <IconButton
            label="Zoom out"
            variant="quiet"
            disabled={!zoom}
            onClick={() => zoomTo(zoom - 1)}
          >
            <Minus />
          </IconButton>
          <IconButton
            label="Zoom in"
            variant="quiet"
            disabled={zoom === stops.length - 1}
            onClick={() => zoomTo(zoom + 1)}
          >
            <Plus />
          </IconButton>
          <IconButton
            label="Fit map"
            variant="quiet"
            disabled={!zoom}
            onClick={() => zoomTo(0)}
          >
            <Scan />
          </IconButton>
          {expand && (
            <IconButton
              label="Expand map"
              aria-haspopup="dialog"
              onClick={expand}
            >
              <Expand />
            </IconButton>
          )}
        </div>
      </div>
      <div
        className="rg-map-window"
        style={{ aspectRatio }}
        ref={view}
        data-zoom={zoom > 0 || undefined}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerCancel={() => {
          pan.current = null;
        }}
        onClickCapture={(e) => {
          if (e.detail && pan.current?.moved) e.stopPropagation();
          pan.current = null;
        }}
      >
        <div
          className="rg-map"
          data-portrait={narrow || undefined}
          data-iceplex={drawing.image?.startsWith("iceplex-") || undefined}
          style={{
            aspectRatio,
            width: `${100 * (stops[zoom] ?? 1)}%`,
          }}
        >
          {aerial && (
            <img
              className="rg-map-layer rg-aerial"
              alt=""
              draggable={false}
              src={media(aerial)}
            />
          )}
          {drawing.image && (
            <img
              className="rg-map-layer"
              alt=""
              draggable={false}
              src={media(drawing.image)}
            />
          )}
          <Route drawing={drawing} trace={trace} active={active} />
          {drawing.pins.map((p) => (
            <button
              key={`${p.id}-${p.x}-${p.y}`}
              type="button"
              className="rg-map-pin"
              data-kind={p.style}
              data-place={p.id}
              data-sheet={p.id === sheet || undefined}
              data-room={p.id === "roomArea" || undefined}
              data-shape={p.width > p.height ? "across" : "down"}
              aria-pressed={p.id === active}
              aria-label={label(p)}
              style={{
                left: `${(100 * p.x) / width}%`,
                top: `${(100 * p.y) / height}%`,
                width: p.width ? `${(100 * p.width) / width}%` : undefined,
                height: p.height ? `${(100 * p.height) / height}%` : undefined,
              }}
              onClick={() => onPick(p.id)}
            >
              <PinName pin={p} />
            </button>
          ))}
        </div>
      </div>
      {caption}
    </div>
  );
}

export function InteractiveMap(props: MapProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Canvas props={props} expand={() => setOpen(true)} />
      {open && (
        <Modal
          title={props.title}
          className="rg-map-modal"
          wide
          onClose={() => setOpen(false)}
        >
          <Canvas props={props} />
        </Modal>
      )}
    </>
  );
}
