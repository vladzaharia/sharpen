import type { ComponentProps } from "react";
import { useFieldValidity } from "./field-validity.js";

export function JsonInput({
  value,
  onValueChange,
  onChange,
  validate,
  ref,
  ...props
}: Omit<ComponentProps<"textarea">, "children" | "defaultValue" | "value"> & {
  value: string;
  onValueChange: (text: string) => void;
  validate?: (data: unknown) => string | undefined;
}) {
  function issue(text: string) {
    if (!text) return "";
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return "Enter valid JSON.";
    }
    return validate?.(data) ?? "";
  }
  const control = useFieldValidity<HTMLTextAreaElement>(ref, issue(value));
  return (
    <textarea
      rows={4}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      dir="ltr"
      {...props}
      ref={control}
      value={value}
      onChange={(event) => {
        const text = event.currentTarget.value;
        event.currentTarget.setCustomValidity(issue(text));
        onChange?.(event);
        onValueChange(text);
      }}
    />
  );
}
