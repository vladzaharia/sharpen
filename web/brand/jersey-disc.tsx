import { Check, Clock, Minus, X } from "lucide-react";
import type { ComponentType } from "react";
import "./css/core.css";

export type JerseySize = 24 | 32 | 40 | 44 | 48 | 92;
export type JerseyVariant = "default" | "me" | "gap";
export type RollCall = "notMarked" | "here" | "late" | "noShow" | "excused";

const STATES: Record<
  RollCall,
  { word: string; Glyph: ComponentType<{ "aria-hidden"?: boolean }> | null }
> = {
  notMarked: { word: "not marked", Glyph: null },
  here: { word: "here", Glyph: Check },
  late: { word: "late", Glyph: Clock },
  noShow: { word: "no-show", Glyph: X },
  excused: { word: "excused", Glyph: Minus },
};

/** Round jersey number, shown exactly as given ("00" and "7" both survive). `rollCall` colours it and adds a 16 px glyph chip; `gap` is a dashed empty seat. Named "Jersey N" plus the state in words. */
export function JerseyDisc({
  number,
  size = 32,
  variant = "default",
  rollCall,
}: {
  number: string;
  size?: JerseySize;
  variant?: JerseyVariant;
  rollCall?: RollCall;
}) {
  const state = rollCall ? STATES[rollCall] : null;
  const gap = variant === "gap" && !rollCall;
  const label = gap
    ? "Open spot"
    : `Jersey ${number}${state ? `, ${state.word}` : variant === "me" ? ", you" : ""}`;
  const Glyph = state?.Glyph;
  const kind = rollCall
    ? `jersey-disc--${rollCall}`
    : `jersey-disc--${variant}`;
  return (
    <span
      className={`jersey-disc jersey-disc--${size} ${kind}`}
      role="img"
      aria-label={label}
    >
      {gap ? null : number}
      {Glyph ? (
        <i className="jersey-disc__glyph">
          <Glyph aria-hidden />
        </i>
      ) : null}
    </span>
  );
}
