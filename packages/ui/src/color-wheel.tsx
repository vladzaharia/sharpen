import {
  type ComponentProps,
  type PointerEvent,
  useId,
  useMemo,
  useRef,
} from "react";
import { axis, ChannelNumber } from "./color-channel.js";
import { type ColorControl, limit } from "./color-value.js";

// One short arc reused around the wheel. The spectrum is available in SSR
// and print, even when scripts cannot run.
const angles = Array.from({ length: 120 }, (_, i) => i * 3);

export function ColorWheel({
  value,
  onValueChange,
  disabled,
  label = "Hue",
  className = "",
  ...props
}: ColorControl &
  Omit<ComponentProps<"div">, "children"> & {
    label?: string;
  }) {
  const id = useId();
  const arcs = useMemo(
    () =>
      angles.map((hue) => (
        <use
          key={hue}
          href={`#${id}-arc`}
          transform={`rotate(${hue - 92} 60 60)`}
          stroke={`hsl(${hue} 100% 50%)`}
        />
      )),
    [id],
  );
  const slider = useRef<HTMLInputElement>(null);
  const control = { value, onValueChange, disabled };
  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    if (Math.hypot(x, y) < box.width / 10) return;
    const hue = (Math.round((Math.atan2(x, -y) * 180) / Math.PI) + 360) % 360;
    onValueChange({ ...value, hue });
  }
  return (
    <div {...props} className={`ui-color-wheel ${className}`}>
      <label htmlFor={id}>{label}</label>
      <div
        className="ui-color-wheel__ring"
        onPointerDown={(event) => {
          if (
            event.button ||
            !event.isPrimary ||
            slider.current?.matches(":disabled")
          )
            return;
          event.preventDefault();
          slider.current?.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          point(event);
        }}
        onPointerMove={(event) => {
          if (
            !disabled &&
            event.currentTarget.hasPointerCapture(event.pointerId)
          )
            point(event);
        }}
      >
        <svg viewBox="0 0 120 120" aria-hidden>
          <defs>
            <circle
              id={`${id}-arc`}
              cx="60"
              cy="60"
              r="49"
              pathLength="360"
              strokeWidth="17"
              strokeDasharray="3.6 360"
              fill="none"
            />
          </defs>
          {arcs}
          <g transform={`rotate(${limit(value.hue, 360)} 60 60)`}>
            <circle
              cx="60"
              cy="11"
              r="7.5"
              fill="none"
              stroke="#000"
              strokeWidth="3"
            />
            <circle
              cx="60"
              cy="11"
              r="7.5"
              fill="none"
              stroke="#fff"
              strokeWidth="1.5"
            />
          </g>
        </svg>
        <input type="range" {...axis(control, "hue")} ref={slider} id={id} />
      </div>
      <ChannelNumber {...control} channel="hue" label={label} hideLabel />
    </div>
  );
}
