import { Minus, Plus } from "lucide-react";
import { IconButton } from "./buttons.js";

export function StepActions({
  label,
  disabled,
  decrease,
  increase,
}: {
  label: string;
  disabled?: boolean;
  decrease?: () => void;
  increase?: () => void;
}) {
  return (
    <div className="step-actions">
      <IconButton
        label={`Decrease ${label}`}
        onClick={decrease}
        disabled={disabled}
        aria-disabled={!decrease || undefined}
      >
        <Minus aria-hidden size={18} />
      </IconButton>
      <IconButton
        label={`Increase ${label}`}
        onClick={increase}
        disabled={disabled}
        aria-disabled={!increase || undefined}
      >
        <Plus aria-hidden size={18} />
      </IconButton>
    </div>
  );
}
