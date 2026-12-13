import { Eye, EyeOff } from "lucide-react";
import { type ComponentProps, useId, useState } from "react";
import { IconButton } from "./buttons.js";

export type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
};

export function PasswordInput({
  strength,
  disabled,
  id,
  "aria-describedby": describedBy,
  ...props
}: Omit<ComponentProps<"input">, "type" | "children"> & {
  strength?: PasswordStrength;
}) {
  const [visible, setVisible] = useState(false);
  const autoId = useId();
  const inputId = id ?? autoId;
  const meterId = `${inputId}-strength`;
  const shown = visible && !disabled;
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="password-input">
      <div className="password-input__control">
        <input
          {...props}
          disabled={disabled}
          id={inputId}
          type={shown ? "text" : "password"}
          aria-describedby={
            [describedBy, strength && meterId].filter(Boolean).join(" ") ||
            undefined
          }
        />
        <IconButton
          label={shown ? "Hide password" : "Show password"}
          variant="quiet"
          aria-controls={inputId}
          disabled={disabled}
          onClick={() => setVisible(!shown)}
        >
          <Icon size={20} aria-hidden />
        </IconButton>
      </div>
      {strength && (
        <div className="password-input__score">
          <meter
            aria-label="Password strength"
            aria-valuetext={strength.label}
            min={0}
            max={4}
            value={strength.score}
          />
          <span id={meterId} aria-live="polite">
            {strength.label}
          </span>
        </div>
      )}
    </div>
  );
}
