import type { ReactNode } from "react";
import { Ice } from "../lesson/ice";

/** The empty sheet, for a session that has no picture. */
export function Sheet({ children }: { children?: ReactNode }) {
  return (
    <div className="hi-film hi-film--sheet">
      <svg viewBox="-8 -8 216 101" aria-hidden="true" focusable="false">
        <Ice width={900} />
      </svg>
      <b className="hi-film__name">{children}</b>
    </div>
  );
}
