import { Search, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { SCENES } from "../src/copy";
import { Button } from "./ui";
import "./scan-result.css";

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

/** One wording for a label that cannot be opened, on a direct link. The line is the cause or nothing. */
export function labelFailure(
  status: number | undefined,
  message: string,
): { title: readonly [string, string]; line: string; again: boolean } {
  if (status === 404) return { ...SCENES.label, again: false };
  if (status === 403)
    return { title: ["Label", "unavailable"], line: message, again: false };
  return { title: ["Couldn’t load", "this label"], line: "", again: true };
}
