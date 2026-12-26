import { ArrowLeft } from "lucide-react";
import { useId } from "react";
import { feel } from "./feel.js";

/** A digit joins what is there. When that is full, it begins anew. */
export function typeDigit(value: string, digit: string, length: number) {
  return value.length >= length ? digit : value + digit;
}
/** What a keyboard, a paste or a filled-in value leaves of the digits. */
export function typed(was: string, now: string, length: number) {
  const digits = now.replace(/\D/g, "");
  return digits.length === was.length + 1 && digits.startsWith(was)
    ? typeDigit(was, digits.slice(-1), length)
    : digits.slice(0, length);
}

/** Large digits to press, for a number that the page shows. The value stays
 * text, so 0 and 00 differ. A keyboard types into the one field behind them. */
export function Keypad({
  label,
  value,
  onChange,
  length,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The most digits it takes. */
  length: number;
}) {
  const field = useId();
  const change = (next: string) => {
    if (next !== value) onChange(next);
  };
  const key = (next: string) => ({
    type: "button" as const,
    className: "ui-keypad__key",
    // The field takes the same keys, so Tab passes the twelve of them.
    tabIndex: -1,
    "aria-controls": field,
    onClick: () => {
      feel("tick");
      change(next);
    },
  });
  const digit = (n: number) => (
    <button key={n} {...key(typeDigit(value, `${n}`, length))}>
      {n}
    </button>
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a legend would take a cell of the grid.
    <div className="ui-keypad" role="group" aria-label={label}>
      <input
        id={field}
        className="ui-keypad__field"
        aria-label={label}
        // The keys are here already; a phone does not bring its own.
        inputMode="none"
        autoComplete="off"
        value={value}
        onChange={(event) =>
          change(typed(value, event.currentTarget.value, length))
        }
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return;
          event.preventDefault();
          event.stopPropagation();
          change("");
        }}
      />
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit)}
      {/* In words: a cross closes things, and the sheet around the pad has one. */}
      <button {...key("")}>
        <span>Clear</span>
      </button>
      {digit(0)}
      <button {...key(value.slice(0, -1))} aria-label="Delete">
        <ArrowLeft aria-hidden />
      </button>
    </div>
  );
}
