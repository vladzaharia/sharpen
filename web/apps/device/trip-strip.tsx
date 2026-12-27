import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/** What is wrong with a trip, on the slant and dark on every paint, with the way to mend it. */
export function Strip({
  children,
  retry,
  busy,
}: {
  children: ReactNode;
  retry?: () => void;
  busy?: boolean;
}) {
  return (
    <div className="device-trip__strip" role="status">
      <TriangleAlert aria-hidden />
      <span>{children}</span>
      {retry && (
        <button type="button" disabled={busy} onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}
