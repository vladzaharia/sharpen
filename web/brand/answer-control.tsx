import { Check } from "lucide-react";
import { useId } from "react";
import "./css/core.css";

export type AnswerOption = { value: string; label: string };

/** Two or three equal segments as one radio group; the chosen one is Ice with Rafters text. Arrow keys move and choose. `value` null means no answer yet. */
export function AnswerControl({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly [AnswerOption, AnswerOption, AnswerOption?];
  value: string | null;
  onChange: (value: string) => void;
}) {
  const name = useId();
  return (
    <div className="answer-control" role="radiogroup" aria-label={label}>
      {options.map((option) => {
        if (!option) return null;
        const chosen = option.value === value;
        return (
          <label
            className={`answer-control__segment${chosen ? " is-chosen" : ""}`}
            key={option.value}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={chosen}
              onChange={() => onChange(option.value)}
            />
            {chosen ? <Check aria-hidden /> : null}
            {option.label}
          </label>
        );
      })}
    </div>
  );
}
