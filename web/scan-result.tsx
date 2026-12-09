import { Search, SlidersHorizontal } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { Button, Sheet } from "./ui";

/**
 * The one footer under every scan result: the resolving action is primary,
 * then Find player, then Options. It is a sticky sheet footer.
 */
export function ScanFooter({
  primary,
  host,
  onFind,
  onOptions,
}: {
  primary?: ReactNode;
  /** An element a form can portal its own primary action into. */
  host?: Ref<HTMLDivElement>;
  onFind?: () => void;
  onOptions?: () => void;
}) {
  return (
    <div className="scan-footer">
      <div className="scan-primary" ref={host}>
        {primary}
      </div>
      {onFind && (
        <Button onClick={onFind}>
          <Search size={17} aria-hidden /> Find player
        </Button>
      )}
      {onOptions && (
        <Button onClick={onOptions}>
          <SlidersHorizontal size={17} aria-hidden /> Options
        </Button>
      )}
    </div>
  );
}

export function ScanResult({
  title,
  children,
  primary,
  onFind,
  onOptions,
  onClose,
}: {
  title: string;
  children?: ReactNode;
  primary: ReactNode;
  onFind: () => void;
  onOptions: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <ScanFooter primary={primary} onFind={onFind} onOptions={onOptions} />
      }
    >
      {children}
    </Sheet>
  );
}

/** One wording for a label that cannot be opened, in the scanner and on a direct link. */
export function labelFailure(status: number | undefined, message: string) {
  return {
    title:
      status === 403
        ? "Label unavailable"
        : status === 404
          ? "Unknown label"
          : "Scanner",
    text: status === 404 ? "Code not recognised." : message,
  };
}
