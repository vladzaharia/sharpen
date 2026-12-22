import type { MouseEvent } from "react";
import { toast } from "./toast.js";

export type Blockable = {
  /** Why it cannot be used now. The control looks disabled, keeps its label
   * and its focus, and a press says the reason. */
  blocked?: string;
};

export const sayBlocked = (reason: string) =>
  toast(reason, "neutral", "blocked");

/** Joins the ids of several descriptions. */
export const describedBy = (...ids: (string | false | undefined)[]) =>
  ids.filter(Boolean).join(" ") || undefined;

/** For a control that is one button or link. It replaces every handler that
 * could act on a press, also the ones a menu or popover puts on its trigger. */
export function blockedProps(reason: string, note: string, about?: string) {
  return {
    "aria-disabled": true,
    "aria-describedby": describedBy(about, note),
    onClick(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      sayBlocked(reason);
    },
    onMouseDown: undefined,
    onPointerDown: undefined,
    onKeyDown: undefined,
    onKeyUp: undefined,
  };
}
