import type { ReactNode } from "react";

export type Tone = "neutral" | "warning" | "success" | "error";

export function Badge({
  children,
  tone = "neutral",
  fill,
}: {
  children: ReactNode;
  tone?: Tone;
  /** A solid fill with Rafters text, for an exception that needs to stand out. */
  fill?: "warning" | "danger" | "neutral";
}) {
  return (
    <span
      className={`badge badge--${tone}${fill ? ` badge--fill-${fill}` : ""}`}
    >
      {children}
    </span>
  );
}
