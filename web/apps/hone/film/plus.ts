import type { Paint } from "../../../../packages/ui/src/paint";

declare module "../../../../packages/ui/src/paint" {
  interface PaintNames {
    /** A page or block that is all Hone+. `plus.css` has its colors. */
    plus: true;
  }
}

export const plusPaint: Paint = "plus";
