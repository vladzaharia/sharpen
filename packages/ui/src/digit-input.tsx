import type { ComponentProps } from "react";

type Digits = Omit<
  ComponentProps<"input">,
  "children" | "value" | "defaultValue" | "maxLength" | "pattern" | "type"
> & {
  value: string;
  onValueChange: (digits: string) => void;
};

const digitsOf = (text: string) => text.replace(/\D/g, "");

function format(digits: string, mask: string) {
  let next = "";
  let index = 0;
  const chars = Array.from(mask);
  const last = chars.lastIndexOf("#");
  for (const [offset, char] of chars.entries()) {
    if (index === digits.length && offset <= last) break;
    next += char === "#" ? digits[index++] : char;
  }
  // Keep an overlong paste visible and invalid. Never silently shorten a code.
  return next + digits.slice(index);
}

/** Keep one native edit surface for autofill, selection, paste and undo.
 * Save the caret in digits instead of offsets in the formatted string. */
function DigitInput({
  value,
  onValueChange,
  onChange,
  mask,
  ...props
}: Digits & { mask: string; type: "text" | "password" | "tel" }) {
  if (!mask.includes("#") || /\d/.test(mask))
    throw new Error("Use # for each digit in the mask.");
  const length = mask.split("#").length - 1;
  const pattern = Array.from(mask, (char) =>
    char === "#" ? "[0-9]" : `\\u{${char.codePointAt(0)?.toString(16)}}`,
  ).join("");
  const display = format(value, mask);
  return (
    <input
      inputMode="numeric"
      dir="ltr"
      data-invalid={`Enter ${length} ${length === 1 ? "digit" : "digits"}.`}
      {...props}
      value={display}
      pattern={pattern}
      onChange={(event) => {
        const input = event.currentTarget;
        const caret = input.selectionStart ?? input.value.length;
        let count = digitsOf(input.value.slice(0, caret)).length;
        let next = digitsOf(input.value);
        const action = (event.nativeEvent as InputEvent).inputType;
        if (next === value && input.value.length < display.length) {
          // Backspacing a separator should also delete the preceding digit.
          if (action === "deleteContentBackward" && count) {
            count--;
            next = next.slice(0, count) + next.slice(count + 1);
          } else if (action === "deleteContentForward") {
            next = next.slice(0, count) + next.slice(count + 1);
          }
        }
        const formatted = format(next, mask);
        if (input.value !== formatted) {
          input.value = formatted;
          const offset = format(next.slice(0, count), mask).length;
          input.setSelectionRange(offset, offset);
        }
        onChange?.(event);
        onValueChange(next);
      }}
    />
  );
}

export function CodeInput({
  digits = 6,
  className = "",
  ...props
}: Digits & { digits?: number }) {
  return (
    <DigitInput
      autoComplete="one-time-code"
      {...props}
      className={`code-input ${className}`}
      type="text"
      mask={"#".repeat(digits)}
    />
  );
}

export function MaskedInput({
  mask,
  type = "text",
  ...props
}: Digits & { mask: string; type?: "text" | "tel" | "password" }) {
  return (
    <DigitInput
      inputMode={type === "tel" ? "tel" : "numeric"}
      {...props}
      type={type}
      mask={mask}
    />
  );
}
