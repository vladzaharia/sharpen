import type { ReactNode } from "react";
import { Button, Poster } from "../../packages/ui/src";

/** A thing that is no longer there: its name, "unavailable", and one button to
 * its list. The page around it keeps its own drawing and frame. */
export function Gone({
  lines,
  action,
  go,
  as,
  children,
}: {
  lines: string[];
  action: string;
  go: () => void;
  /** The heading, where the frame has none of its own. */
  as?: "h1" | "p";
  /** Other places to go, after the list. */
  children?: ReactNode;
}) {
  return (
    <>
      <Poster as={as} lines={lines} cap={0.2} />
      <div className="shell-shell__gone">
        <Button variant="primary" size="big" onClick={go}>
          {action}
        </Button>
        {children}
      </div>
    </>
  );
}
