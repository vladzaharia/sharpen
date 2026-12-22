import type { ComponentProps } from "react";

/** The foot of a stage: the one thing to press, then `Actions`. They stand on
 * one line where the page is wide. */
export function Foot({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`ui-foot ${className}`} />;
}
