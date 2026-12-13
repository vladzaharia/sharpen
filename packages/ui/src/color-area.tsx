import { type ComponentProps, type PointerEvent, useId, useRef } from "react";
import { Fieldset } from "./choices.js";
import { axis, ChannelNumber, channelLabel } from "./color-channel.js";
import { type ColorControl, formatColor, limit } from "./color-value.js";

export function ColorArea({
  label = "Saturation and brightness",
  hideLabel,
  value,
  onValueChange,
  disabled,
  className = "",
  ...props
}: ColorControl &
  Omit<ComponentProps<"fieldset">, "children"> & {
    label?: string;
    hideLabel?: boolean;
  }) {
  const first = useRef<HTMLInputElement>(null);
  const control = { value, onValueChange, disabled };
  const hue = formatColor({
    ...value,
    saturation: 100,
    brightness: 100,
    alpha: 100,
  });
  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const saturation = limit(
      Math.round(((event.clientX - box.left) / box.width) * 100),
    );
    const brightness = limit(
      Math.round(((box.bottom - event.clientY) / box.height) * 100),
    );
    onValueChange({ ...value, saturation, brightness });
  }
  const id = useId();
  return (
    <Fieldset
      {...props}
      label={label}
      hideLabel={hideLabel}
      disabled={disabled}
      className={`ui-color-area ${className}`}
    >
      <div
        className="ui-color-area__plane"
        onPointerDown={(event) => {
          if (
            !event.isPrimary ||
            event.button ||
            first.current?.matches(":disabled")
          )
            return;
          event.preventDefault();
          first.current?.focus({ preventScroll: true });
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
        <svg width="100%" height="100%" aria-hidden>
          <defs>
            <linearGradient id={`${id}-s`}>
              <stop stopColor="#fff" />
              <stop offset="1" stopColor={hue} />
            </linearGradient>
            <linearGradient id={`${id}-v`} x2="0" y2="1">
              <stop stopColor="#000" stopOpacity="0" />
              <stop offset="1" stopColor="#000" />
            </linearGradient>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${id}-s)`} />
          <rect width="100%" height="100%" fill={`url(#${id}-v)`} />
        </svg>
        <span
          aria-hidden
          className="ui-color-thumb"
          style={{
            left: `${limit(value.saturation)}%`,
            top: `${100 - limit(value.brightness)}%`,
            backgroundColor: formatColor(value, false),
          }}
        />
        <input
          type="range"
          {...axis(control, "saturation")}
          ref={first}
          aria-label={channelLabel.saturation}
        />
        <input
          type="range"
          {...axis(control, "brightness")}
          aria-label={channelLabel.brightness}
          aria-orientation="vertical"
        />
      </div>
      <div className="ui-color-area__numbers">
        <ChannelNumber {...control} channel="saturation" />
        <ChannelNumber {...control} channel="brightness" />
      </div>
    </Fieldset>
  );
}
