import { useChangeMotion } from "./motion.js";
import { Plate, type PlateState } from "./plate.js";

export type JerseySize = 24 | 32 | 40 | 44 | 48 | 92;
export type JerseyVariant = "default" | "me" | "gap";
export type RollCall = "notMarked" | "here" | "late" | "noShow" | "excused";

const STATES: Record<RollCall, { word: string; state: PlateState }> = {
  notMarked: { word: "not marked", state: "unmarked" },
  here: { word: "here", state: "here" },
  late: { word: "late", state: "late" },
  noShow: { word: "no-show", state: "out" },
  excused: { word: "excused", state: "excused" },
};

/** Keep "0", "00" and missing numbers distinct. An unnumbered player
 * keeps the same space in a list. Only an explicit gap is an open seat. */
export function JerseyDisc({
  number,
  size = 32,
  variant = "default",
  rollCall,
}: {
  number?: string | number | null;
  size?: JerseySize;
  variant?: JerseyVariant;
  rollCall?: RollCall;
}) {
  const gap = variant === "gap";
  const digits = gap ? "" : String(number ?? "").trim();
  const roll = rollCall && !gap ? STATES[rollCall] : null;
  const vacant = !digits && !gap && !roll;
  const label = gap
    ? "Open spot"
    : [
        digits ? `Jersey ${digits}` : "No jersey number",
        variant === "me" && "you",
        roll?.word,
      ]
        .filter(Boolean)
        .join(", ");
  const ref = useChangeMotion<HTMLSpanElement>(label, "pop");
  const className = [
    "jersey-disc",
    `jersey-disc--${size}`,
    `jersey-disc--${variant}`,
    roll && `jersey-disc--${rollCall}`,
    vacant && "jersey-disc--blank",
  ]
    .filter(Boolean)
    .join(" ");
  if (vacant) return <span ref={ref} className={className} aria-hidden />;
  return (
    <Plate
      ref={ref}
      className={className}
      number={digits}
      me={variant === "me"}
      state={gap ? "open" : roll?.state}
      label={label}
    />
  );
}
