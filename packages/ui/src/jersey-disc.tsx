import { Check, Clock, type LucideIcon, Minus, X } from "lucide-react";
import { useChangeMotion } from "./motion.js";

export type JerseySize = 24 | 32 | 40 | 44 | 48 | 92;
export type JerseyVariant = "default" | "me" | "gap";
export type RollCall = "notMarked" | "here" | "late" | "noShow" | "excused";

const STATES: Record<RollCall, { word: string; Glyph: LucideIcon | null }> = {
  notMarked: { word: "not marked", Glyph: null },
  here: { word: "here", Glyph: Check },
  late: { word: "late", Glyph: Clock },
  noShow: { word: "no-show", Glyph: X },
  excused: { word: "excused", Glyph: Minus },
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
  const state = rollCall && !gap ? STATES[rollCall] : null;
  const Glyph = state?.Glyph;
  const vacant = !digits && !gap && !state;
  const label = gap
    ? "Open spot"
    : [
        digits ? `Jersey ${digits}` : "No jersey number",
        variant === "me" && "you",
        state?.word,
      ]
        .filter(Boolean)
        .join(", ");
  const ref = useChangeMotion<HTMLSpanElement>(label, "pop");
  return (
    <span
      ref={ref}
      className={[
        "jersey-disc",
        `jersey-disc--${size}`,
        `jersey-disc--${variant}`,
        state && `jersey-disc--${rollCall}`,
        digits.length > 2 && "jersey-disc--long",
        vacant && "jersey-disc--blank",
      ]
        .filter(Boolean)
        .join(" ")}
      role="img"
      aria-label={vacant ? undefined : label}
      aria-hidden={vacant || undefined}
    >
      {digits}
      {Glyph ? (
        <i className="jersey-disc__glyph">
          <Glyph aria-hidden />
        </i>
      ) : null}
    </span>
  );
}
