import { Check } from "lucide-react";
import { type ComponentProps, type ReactElement, useId, useState } from "react";
import { type Blockable, sayBlocked } from "./blocked.js";
import { type ChoiceOption, Fieldset } from "./choices.js";
import { useChoice, useControlRef, useFormReset } from "./input-state.js";
import { Slab } from "./slab.js";

export type ChoiceItem<V extends string = string> = {
  value: V;
  label: string;
  /** A decorative icon beside the words. An answer shows it once it holds. */
  sign?: ReactElement;
};

/** Choose one of two to five. As an `answer` it is green, amber and snow, and
 * an arrow key moves the focus without sending anything. */
export function Choice<V extends string>({
  label,
  options,
  value,
  onChange,
  pending = null,
  answer = false,
  blocked,
}: {
  label: string;
  options: readonly ChoiceItem<V>[];
  value: V | null;
  onChange: (value: V) => void;
  pending?: V | null;
  answer?: boolean;
} & Blockable) {
  const note = useId();
  return (
    <>
      <Slab
        label={label}
        options={
          answer
            ? options.map((option) => ({ sign: <Check />, ...option }))
            : options
        }
        value={value}
        pending={pending}
        onChange={onChange}
        buttons={answer}
        answer={answer}
        note={blocked && note}
        onBlocked={blocked ? () => sayBlocked(blocked) : undefined}
      />
      {blocked && (
        <span hidden id={note}>
          {blocked}
        </span>
      )}
    </>
  );
}

/** A `Choice` that is a form field, with a legend, a name and a reset. */
export function Segmented({
  options,
  value,
  defaultValue,
  onValueChange,
  label,
  hideLabel,
  error,
  required,
  name,
  disabled,
  className = "",
  ref,
  ...props
}: {
  options: readonly ChoiceOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  required?: boolean;
} & Pick<
  ComponentProps<typeof Fieldset>,
  | "label"
  | "hideLabel"
  | "error"
  | "name"
  | "disabled"
  | "form"
  | "ref"
  | "id"
  | "className"
  | "aria-describedby"
>) {
  const node = useControlRef(ref);
  const [invalid, setInvalid] = useState(false);
  const [current, change] = useChoice(
    node,
    { value, defaultValue, onValueChange },
    "",
  );
  const missing =
    required &&
    !options.some((item) => !item.disabled && item.value === current);
  useFormReset(node, () => setInvalid(false));
  return (
    <Fieldset
      {...props}
      ref={node}
      label={label}
      hideLabel={hideLabel}
      disabled={disabled}
      className={className}
      error={error || (invalid && missing ? "Choose an option." : null)}
      onInvalidCapture={(event) => {
        event.preventDefault();
        setInvalid(true);
      }}
    >
      <Slab
        name={name}
        form={props.form}
        required={required}
        disabled={disabled}
        options={options.map((option) => ({
          value: option.value,
          label: option.content ?? option.label,
          say: option.content != null ? option.label : undefined,
          disabled: option.disabled,
        }))}
        value={current}
        onChange={(next) => {
          setInvalid(false);
          change(next);
        }}
      />
    </Fieldset>
  );
}
