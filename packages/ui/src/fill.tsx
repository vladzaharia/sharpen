import type { CSSProperties, ReactNode } from "react";

/** A drawing that takes the room that is left in an open block, and steps
 * aside when there is too little. */
export function Fill({
  ratio,
  small = false,
  children,
}: {
  /** Its width divided by its height. */
  ratio: number;
  /** Still worth drawing at 110 px of height. */
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="ui-fill" data-small={small ? "" : undefined}>
      <div
        className="ui-fill__drawing"
        style={{ "--ratio": ratio } as CSSProperties}
      >
        {children}
      </div>
    </div>
  );
}
