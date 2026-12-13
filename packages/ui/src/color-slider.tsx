import { type ComponentProps, useId } from "react";
import { axis, ChannelNumber, channelLabel } from "./color-channel.js";
import { Transparency } from "./color-swatch.js";
import {
  type ColorChannel,
  type ColorControl,
  type ColorValue,
  formatColor,
} from "./color-value.js";

function scale(channel: ColorChannel, value: ColorValue) {
  const points =
    channel === "hue" ? [0, 60, 120, 180, 240, 300, 360] : [0, 100];
  return points.map((point) => ({
    offset: point / (channel === "hue" ? 360 : 100),
    color: formatColor(
      channel === "hue"
        ? { hue: point, brightness: 100, saturation: 100, alpha: 100 }
        : { ...value, [channel]: point },
      false,
    ),
  }));
}

export function ColorSlider({
  channel,
  label = channelLabel[channel],
  value,
  onValueChange,
  disabled,
  id,
  className = "",
  ...props
}: ColorControl &
  Omit<
    ComponentProps<"input">,
    | "type"
    | "value"
    | "defaultValue"
    | "children"
    | "min"
    | "max"
    | "step"
    | "onChange"
  > & {
    channel: ColorChannel;
    label?: string;
  }) {
  const generated = useId();
  const slider = id ?? generated;
  const colors = scale(channel, value);
  const control = { value, onValueChange, disabled };
  return (
    <div className="ui-color-slider">
      <label htmlFor={slider}>{label}</label>
      <div className="ui-color-track">
        <svg width="100%" height="100%" aria-hidden>
          <defs>
            <linearGradient id={`${generated}-scale`}>
              {colors.map(({ color, offset }) => (
                <stop
                  key={offset}
                  offset={offset}
                  stopColor={color}
                  stopOpacity={channel === "alpha" ? offset : 1}
                />
              ))}
            </linearGradient>
          </defs>
          {channel === "alpha" && <Transparency />}
          <rect width="100%" height="100%" fill={`url(#${generated}-scale)`} />
        </svg>
        <input
          {...props}
          type="range"
          {...axis(control, channel)}
          id={slider}
          dir="ltr"
          className={`ui-color-track__range ${className}`}
        />
      </div>
      <ChannelNumber {...control} channel={channel} label={label} hideLabel />
    </div>
  );
}
