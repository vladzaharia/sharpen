import type { PinIcon } from "./symbols";

// The wide and portrait drawings share a coordinate system for walking routes.
// A trace is either a known path or a landmark. A point alone never draws a
// line through a wall or across the ice.
export type Point = [x: number, y: number];
export type Trace = string | Point;
export type Step = [title: string, detail: string];
export type Way = {
  steps: Step[];
  tips?: string[];
  path?: Trace;
  narrowPath?: Trace;
  transfer?: Trace;
};
export type Place = {
  name: string;
  hint: string;
  terms?: string;
  upstairs?: boolean;
  way: Way;
  alternate?: Way;
};
export type Layout<T> = { wide: T; narrow: T };
export type PinStyle =
  | "room"
  | "rink"
  | "door"
  | "service"
  | "token"
  | "hall"
  | "station"
  | "parking"
  | "callout"
  | "gate"
  | "town";
export type Pin = {
  id: string;
  style: PinStyle;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  icon?: PinIcon;
  label?: string;
  to?: Point;
  /** The side a flag stands on, where it does not stand on its middle. */
  anchor?: "start" | "end";
};
export function pin(
  id: string,
  style: PinStyle,
  x: number,
  y: number,
  width: number,
  height: number,
  text: string,
  icon?: PinIcon,
  label?: string,
  to?: Point,
): Pin {
  return { id, style, x, y, width, height, text, icon, label, to };
}
export type Drawing = {
  width: number;
  height: number;
  image?: string;
  /** Turns a way that is written for the wide drawing. */
  transform?: string;
  pins: Pin[];
  streets?: {
    base: string;
    center: Point;
    scale: number;
    outline: string;
    names: [x: number, y: number, angle: number, label: string][];
  };
  path?: string;
  /** The walls of the building from above, on an aerial picture. */
  outline?: { at: string; d: string };
};
export type Approach = {
  name: string;
  hint: string;
  entrance: string;
  route?: Layout<Drawing>;
  path?: string;
};
export type Survey = {
  doors: [string, ...string[]];
  photo: string;
  alt: string;
  landmark: string;
  evidence: string;
  rooms: string;
  floor: Layout<Drawing>;
  upper: Layout<Drawing>;
  campus?: Layout<Drawing>;
  places: Record<string, Place>;
  trips: Record<string, Approach>;
};
export const media = (file: string) => `/rink-media/${file}`;

/** Pins are authored with the corresponding place or approach in one survey. */
export function stopAt<T>(items: Record<string, T>, key: string): T {
  const item = items[key];
  if (!item) throw new Error(`Missing stop ${key}`);
  return item;
}

export function pinLabel(survey: Survey, pin: Pin) {
  const item = pin.id.startsWith("@")
    ? survey.trips[pin.id.slice(1)]
    : survey.places[pin.id];
  if (!item) return pin.text;
  const name = [item.name, item.hint].filter(Boolean).join(" · ");
  if (pin.label) return pin.label;
  if (
    !pin.text ||
    pin.style === "rink" ||
    pin.style === "room" ||
    name.toLowerCase().includes(pin.text.toLowerCase())
  )
    return name;
  return `${pin.text} · ${name}`;
}
