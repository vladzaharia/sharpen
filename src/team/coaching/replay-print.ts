import type { ReplaySpot } from "./replay-format";

// Positive codes describe the visible sweater. They do not say which club
// is home or who is wearing it. Keep in sync with vision.sweater.Color.
export const shirtColors = [
  "",
  "White",
  "Black",
  "Gray",
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Teal",
  "Blue",
  "Navy",
  "Purple",
  "Pink",
  "Maroon",
  "Light blue",
  "Gold",
  "Lime",
] as const;

export function validColor(color: unknown): color is number {
  return (
    typeof color === "number" &&
    Number.isInteger(color) &&
    color > 0 &&
    color < shirtColors.length
  );
}

// A selection key for this recording only, never serialized as a jersey.
// Identically numbered skaters in different colours have separate jumps.
export function printKey(jersey: number, color = 0): number {
  return jersey + (validColor(color) ? 100 * color : 0);
}

export function printNumber(key: number) {
  return key % 100;
}

export function printColor(key: number) {
  return Math.floor(key / 100);
}

export function printLabel(key: number) {
  const color = shirtColors[printColor(key)];
  return `#${printNumber(key)}${color ? `, ${color.toLowerCase()}` : ""}`;
}

export function sightingLabel(key: number) {
  return printColor(key)
    ? printLabel(key)
    : `${printLabel(key)}, color unclear`;
}

export function samePrint(a: ReplaySpot, b: ReplaySpot) {
  return (
    a[14] != null &&
    a[14] === b[14] &&
    (!validColor(a[8]) || !validColor(b[8]) || a[8] === b[8])
  );
}

/** A number alone moves every matching sweater together. A confirmed color
 * narrows the match. This is presentation only, never an auto-selection. */
export type ViewerPrint = { number: number; color?: number };
export function viewerPrint(key: number, viewer?: ViewerPrint) {
  return (
    viewer !== undefined &&
    printNumber(key) === viewer.number &&
    (viewer.color === undefined || printColor(key) === viewer.color)
  );
}
