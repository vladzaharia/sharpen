import { type ComponentProps, useMemo } from "react";
import { useFieldValidity } from "./field-validity.js";
import { StepActions } from "./step-actions.js";

function amount(value: number, places: number) {
  const sign = value < 0 ? "-" : "";
  const digits = String(Math.abs(value)).padStart(places + 1, "0");
  return (
    sign +
    (places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits)
  );
}

/** Keep incomplete edits as text. Parse and step in integer minor units. */
export function MoneyInput({
  currency,
  value,
  onChange,
  onValueChange,
  step = 1,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
  disabled,
  readOnly,
  onKeyDown,
  ref,
  stepLabel = "amount",
  ...props
}: Omit<
  ComponentProps<"input">,
  "children" | "defaultValue" | "value" | "type" | "step" | "min" | "max"
> & {
  currency: string;
  value: string;
  onValueChange: (text: string, minorUnits: number | null) => void;
  step?: number;
  min?: number;
  max?: number;
  stepLabel?: string;
}) {
  const places = useMemo(
    () =>
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2,
    [currency],
  );
  if (![step, min, max].every(Number.isSafeInteger) || step <= 0 || min > max)
    throw new RangeError(
      "Use whole minor units, a positive step and ordered limits.",
    );
  function parse(text: string) {
    if (!text) return { minor: null, error: "" };
    const match = /^(-?)(\d+)(?:[.,](\d*))?$/.exec(text);
    const decimal = match?.[3];
    if (
      !match ||
      (decimal !== undefined && (!places || decimal.length > places))
    )
      return {
        minor: null,
        error: `Enter an amount in ${currency}, like ${amount(1, places)}.`,
      };
    const minor = Number(
      (match[1] ?? "") + (match[2] ?? "") + (decimal ?? "").padEnd(places, "0"),
    );
    if (minor < min || minor > max)
      return {
        minor: null,
        error:
          minor < min
            ? `Minimum ${amount(min, places)} ${currency}.`
            : `Maximum ${amount(max, places)} ${currency}.`,
      };
    return { minor, error: "" };
  }
  const { minor, error } = parse(value);
  const control = useFieldValidity<HTMLInputElement>(ref, error);
  function stepBy(delta: number) {
    if (minor === null || disabled || readOnly) return;
    const next = minor + delta;
    if (next < min || next > max) return;
    return () => onValueChange(amount(next, places), next);
  }
  const increase = stepBy(step);
  const decrease = stepBy(-step);
  return (
    <div className="money-input">
      <input
        dir="ltr"
        inputMode="decimal"
        {...props}
        ref={control}
        type="text"
        disabled={disabled}
        readOnly={readOnly}
        value={value}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            (event.key === "ArrowUp" ? increase : decrease)?.();
          }
        }}
        onChange={(event) => {
          const text = event.currentTarget.value;
          const next = parse(text);
          event.currentTarget.setCustomValidity(next.error);
          onChange?.(event);
          onValueChange(text, next.minor);
        }}
      />
      <StepActions
        label={stepLabel}
        disabled={disabled || readOnly}
        increase={increase}
        decrease={decrease}
      />
    </div>
  );
}
