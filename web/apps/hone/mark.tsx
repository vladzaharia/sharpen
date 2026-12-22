import type { CSSProperties } from "react";

export type HoneTier = "training" | "plus";
export const honeTitle = (tier?: HoneTier, staff = false) =>
  tier === "training"
    ? staff
      ? "Practice"
      : "Training"
    : tier === "plus"
      ? "Hone+"
      : "Hone";

export function HoneMark({
  plus = false,
  size = 22,
  label,
}: {
  plus?: boolean;
  size?: number;
  /** Its spoken name, where no word beside it says the same. */
  label?: string;
}) {
  return (
    <svg
      className="hone-mark"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : "true"}
      focusable="false"
      width={size}
      height={size}
      viewBox={plus ? "-1 -26.5 133 133" : "-9 -10 100 100"}
      fill="currentColor"
      stroke="none"
    >
      <g transform="matrix(1 0 -.225 1 18 0)">
        <path d="M0 6 L6 0 H21 V74 L15 80 H0 Z" />
        <path d="M16 30 H49 V50 H16Z" />
        <path transform="translate(43)" d="M0 6 L6 0 H21 V74 L15 80 H0 Z" />
      </g>
      {plus && (
        <path
          className="hone-plus"
          transform="translate(107 40)"
          d="M-8 -19 L-3 -24 H8 V-8 H24 V3 L19 8 H8 V19 L3 24 H-8 V8 H-24 V-3 L-19 -8 H-8Z"
        />
      )}
    </svg>
  );
}
/** The sign of Hone+, as high as its letters. The ground decides its colour: on
 * black it is teal, on any other paint and on film it brings its own black. */
export function PlusMark({
  size = "1em",
  label,
  tag,
}: {
  /** Its height in CSS. */
  size?: string;
  label?: string;
  /** Always on its black, for a corner of a picture. */
  tag?: boolean;
}) {
  return (
    <span
      className="hone-mark__plus"
      style={{ "--mark": size } as CSSProperties}
      data-plus-tag={tag ? "" : undefined}
    >
      {label && <span className="sr-only">{label}</span>}
      <svg viewBox="0 0 131 80" aria-hidden="true" focusable="false">
        <g transform="matrix(1 0 -.225 1 18 0)">
          <path d="M0 6 6 0H21V74L15 80H0Z" />
          <path d="M16 30H49V50H16Z" />
          <path transform="translate(43)" d="M0 6 6 0H21V74L15 80H0Z" />
        </g>
        <path d="M99 21 104 16H115V32H131V43L126 48H115V59L110 64H99V48H83V37L88 32H99Z" />
      </svg>
    </span>
  );
}
export function HoneNav({ tier, staff }: { tier?: HoneTier; staff?: boolean }) {
  return (
    <>
      <HoneMark plus={tier === "plus"} />
      <span>{honeTitle(tier, staff)}</span>
    </>
  );
}
