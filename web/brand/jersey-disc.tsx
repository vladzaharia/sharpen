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

/** Round jersey number, shown exactly as given ("00" and "7" both survive). `rollCall` colours it and adds a 16 px glyph chip; `me` keeps its Clock fill and ", you" beside a roll-call state; `gap` is a dashed empty seat and wins over any roll-call state (no chip). Named "Jersey N" plus the state in words. */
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
  const gap = variant === "gap";
  const state = rollCall && !gap ? STATES[rollCall] : null;
  const me = variant === "me" ? ", you" : "";
  const label = gap
    ? "Open spot"
    : `Jersey ${number}${me}${state ? `, ${state.word}` : ""}`;
  const Glyph = state?.Glyph;
  const kind =
    state && rollCall
      ? variant === "me"
        ? `jersey-disc--me jersey-disc--${rollCall}`
        : `jersey-disc--${rollCall}`
      : `jersey-disc--${variant}`;
  return (
    <span
      className={`jersey-disc jersey-disc--${size} ${kind}${number.length > 2 ? " jersey-disc--long" : ""}`}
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
