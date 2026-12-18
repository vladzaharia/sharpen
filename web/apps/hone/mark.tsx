import styles from "./mark.css?url";

export type HoneTier = "training" | "plus";
export const honeTitle = (tier?: HoneTier) =>
  tier === "training" ? "Training" : tier === "plus" ? "Hone+" : "Hone";

export function HoneMark({
  plus = false,
  size = 22,
}: {
  plus?: boolean;
  size?: number;
}) {
  return (
    <svg
      className="hone-mark"
      aria-hidden="true"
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
export function HoneNav({ tier }: { tier?: HoneTier }) {
  return (
    <>
      <link rel="stylesheet" href={styles} precedence="hone-mark" />
      <HoneMark plus={tier === "plus"} />
      <span>{honeTitle(tier)}</span>
    </>
  );
}
