import type { ReactNode } from "react";
import { Ice } from "../lesson/ice";

/** The empty sheet, for a session that has no picture. */
export function IceSheet({ children }: { children?: ReactNode }) {
  return (
    <div className="hone-ice__film hone-ice__film--sheet">
      <svg viewBox="-8 -8 216 101" aria-hidden="true" focusable="false">
        <Ice width={900} />
      </svg>
      {children && <b className="hone-ice__film__name">{children}</b>}
    </div>
  );
}
