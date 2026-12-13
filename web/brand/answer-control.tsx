import { Check } from "lucide-react";
import { useId } from "react";

export type AnswerOption = { value: string; label: string };

/** Native radio navigation keeps the focused choice in place through a save. */
export function AnswerControl({
  label,
  options,
  value,
  pending,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly [AnswerOption, AnswerOption, AnswerOption?];
  value: string | null;
  pending?: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <div className="answer-control" role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        if (!option) return null;
        const chosen = option.value === value;
        const id = `${name}-${index}`;
        return (
          <label
            htmlFor={id}
            data-sending={option.value === pending || undefined}
            className={`answer-control__segment${chosen ? " is-chosen" : ""}`}
            key={option.value}
          >
            <input
              type="radio"
              name={name}
              id={id}
              value={option.value}
              checked={chosen}
              disabled={disabled}
              onChange={() => onChange(option.value)}
            />
            <Check aria-hidden />
            <span>{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}
