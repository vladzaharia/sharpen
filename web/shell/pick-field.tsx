import { ChevronRight, CircleAlert } from "lucide-react";
import { type ReactNode, useId } from "react";
import css from "./pick.css?url";
import { Styles } from "./styles";

/** A field whose value is chosen beside it: the label, then one button with what is chosen. */
export function PickField({
  label,
  hideLabel,
  value,
  lead,
  name,
  error,
  disabled,
  onClick,
}: {
  label: string;
  hideLabel?: boolean;
  value: ReactNode;
  lead?: ReactNode;
  name?: string;
  error?: string | null;
  disabled?: boolean;
  onClick: () => void;
}) {
  const id = useId();
  return (
    <div className="field shell-pick__field">
      <Styles href={css} />
      <span className={hideLabel ? "sr-only" : "field-label"} id={id}>
        {label}
      </span>
      <button
        type="button"
        name={name}
        aria-haspopup="dialog"
        aria-labelledby={`${id} ${id}-value`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        {lead}
        <span id={`${id}-value`}>{value}</span>
        <ChevronRight size={18} aria-hidden />
      </button>
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          <CircleAlert size={15} aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}
