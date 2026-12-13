/** Hue in degrees. Other channels are percentages. Keep them unrounded so
 * every byte, including the original alpha, survives a hex round trip. */
export type ColorValue = {
  hue: number;
  saturation: number;
  brightness: number;
  alpha: number;
};
export type ColorChannel = keyof ColorValue;
export type ColorControl = {
  value: ColorValue;
  onValueChange: (next: ColorValue) => void;
  disabled?: boolean;
};

export function limit(n: number, max = 100) {
  if (!Number.isFinite(n)) throw new RangeError("Use finite color values.");
  return Math.max(0, Math.min(n, max));
}

export function parseColor(hex: string): ColorValue {
  if (!/^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(hex))
    throw new TypeError("Use a hex color such as #169b88.");
  const full = hex.length < 6 ? hex.replace(/[a-f\d]/gi, "$&$&") : hex;
  const byte = (i: number) => Number.parseInt(full.slice(i, i + 2), 16);
  const red = byte(1);
  const green = byte(3);
  const blue = byte(5);
  const peak = Math.max(red, green, blue);
  const delta = peak - Math.min(red, green, blue);
  let hue = 0;
  if (delta) {
    if (peak === red) hue = (green - blue) / delta;
    else if (peak === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
  }
  return {
    hue: (hue * 60 + 360) % 360,
    saturation: peak ? (delta * 100) / peak : 0,
    brightness: (peak * 100) / 255,
    alpha: full.length === 9 ? (byte(7) * 100) / 255 : 100,
  };
}

function byte(value: number) {
  return Math.round(value * 255)
    .toString(16)
    .padStart(2, "0");
}

export function formatColor(value: ColorValue, alpha = value.alpha < 100) {
  const h = limit(value.hue, 360) / 60;
  const b = limit(value.brightness) / 100;
  const chroma = (limit(value.saturation) / 100) * b;
  const channel = (offset: number) => {
    const k = (h + offset) % 6;
    return byte(b - chroma * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  const opacity = alpha ? byte(limit(value.alpha) / 100) : "";
  return `#${channel(5)}${channel(3)}${channel(1)}${opacity}`;
}
