import { Search, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./ui";

/**
 * The one footer under every scan result: the resolving action is primary,
 * then Find player, then Options. It is a sticky sheet footer.
 */
export function ScanFooter({
  primary,
  busy,
  onFind,
  onOptions,
}: {
  primary?: ReactNode;
  busy?: boolean;
  onFind?: () => void;
  onOptions?: () => void;
}) {
  return (
    <div className="scan-footer">
      <div className="scan-primary">{primary}</div>
      {onFind && (
        <Button disabled={busy} onClick={onFind}>
          <Search size={17} aria-hidden /> Find player
        </Button>
      )}
      {onOptions && (
        <Button disabled={busy} onClick={onOptions}>
          <SlidersHorizontal size={17} aria-hidden /> Options
        </Button>
      )}
    </div>
  );
}

/** One wording for a label that cannot be opened, on a direct link. */
export function labelFailure(status: number | undefined, message: string) {
  return {
    title:
      status === 403
        ? "Label unavailable"
        : status === 404
          ? "Unknown label"
          : "Lookup failed",
    text: status === 404 ? "" : message,
  };
}
