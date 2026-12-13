import { type ComponentProps, useId, useLayoutEffect, useState } from "react";
import { InFlight } from "./feedback.js";
import { Field, type SelectOption } from "./forms.js";
import { useChoice, useControlRef, useFormReset } from "./input-state.js";

export type ChoiceOption = SelectOption & { disabled?: boolean };

type Label = {
  label: ComponentProps<typeof Field>["label"];
  error?: string | null;
  hideLabel?: boolean;
};

export function Fieldset({
  label,
  hideLabel,
  error,
  children,
  className = "",
  "aria-describedby": describedBy,
  ...props
}: Label & ComponentProps<"fieldset">) {
  const issue = useId();
  return (
    <fieldset
      {...props}
      className={`ui-fieldset ${className}`}
      aria-invalid={error ? true : props["aria-invalid"]}
      aria-describedby={
        [describedBy, error && issue].filter(Boolean).join(" ") || undefined
      }
    >
      <legend className={hideLabel ? "sr-only" : undefined}>{label}</legend>
      {children}
      {error && (
        <p className="field-error" id={issue}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

type CheckProps = Label &
  Omit<ComponentProps<"input">, "type" | "children" | "role" | "readOnly"> & {
    onCheckedChange?: (checked: boolean) => void;
  };

function BinaryInput({
  kind,
  pending,
  indeterminate,
  onCheckedChange,
  onClick,
  onChange,
  ref,
  ...input
}: Omit<CheckProps, keyof Label> & {
  kind: "switch" | "checkbox";
  pending?: boolean;
  indeterminate?: boolean;
}) {
  const node = useControlRef(ref);
  useLayoutEffect(() => {
    if (node.current) node.current.indeterminate = !!indeterminate;
  });
  const control = (
    <input
      {...input}
      type="checkbox"
      ref={node}
      role={kind === "switch" ? "switch" : undefined}
      aria-busy={pending || input["aria-busy"]}
      aria-disabled={pending || input["aria-disabled"]}
      onClick={(event) => {
        if (pending) {
          event.preventDefault();
          event.stopPropagation();
        } else onClick?.(event);
      }}
      onChange={(event) => {
        if (pending) {
          event.stopPropagation();
          return;
        }
        // A pointer click in WebKit need not focus a checkbox. Remember
        // this opener before the caller mounts a confirmation dialog.
        if (kind === "switch")
          event.currentTarget.focus({ preventScroll: true });
        onChange?.(event);
        onCheckedChange?.(event.currentTarget.checked);
      }}
    />
  );
  if (kind === "checkbox") return control;
  return (
    <span className="ui-switch">
      {control}
      <span className="ui-switch__track" aria-hidden>
        <span>{pending && <InFlight>{null}</InFlight>}</span>
      </span>
    </span>
  );
}

function BinaryField({
  label,
  hideLabel,
  error,
  ...input
}: Label & ComponentProps<typeof BinaryInput>) {
  return (
    <Field
      label={label}
      error={error}
      className={`ui-binary ui-binary--${input.kind} ${hideLabel ? "ui-label-hidden" : ""}`}
    >
      <BinaryInput {...input} />
    </Field>
  );
}

export function Checkbox(props: CheckProps & { indeterminate?: boolean }) {
  return <BinaryField {...props} kind="checkbox" />;
}

export function Switch(props: CheckProps & { pending?: boolean }) {
  return <BinaryField {...props} kind="switch" />;
}

type GroupProps = Label & {
  options: readonly ChoiceOption[];
  required?: boolean;
  tiles?: boolean;
} & Pick<
    ComponentProps<"fieldset">,
    | "name"
    | "disabled"
    | "form"
    | "ref"
    | "id"
    | "className"
    | "aria-describedby"
  >;

type SingleProps = GroupProps & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
};

type MultipleProps = GroupProps & {
  value?: readonly string[];
  defaultValue?: readonly string[];
  onValueChange?: (value: string[]) => void;
};

function Choices({
  options,
  label,
  hideLabel,
  required,
  error,
  tiles,
  type,
  segmented,
  name,
  selected,
  onPick,
  className = "",
  ref,
  ...props
}: GroupProps & {
  type: "radio" | "checkbox";
  segmented?: boolean;
  selected: readonly string[];
  onPick: (value: string, checked: boolean) => void;
}) {
  const group = useId();
  const node = useControlRef(ref);
  const [invalid, setInvalid] = useState(false);
  const missing =
    required &&
    !options.some((item) => !item.disabled && selected.includes(item.value));
  useFormReset(node, () => setInvalid(false));
  return (
    <Fieldset
      {...props}
      ref={node}
      label={label}
      hideLabel={hideLabel}
      error={error || (invalid && missing ? "Choose an option." : null)}
      className={`ui-choices ${className}`}
      onInvalidCapture={(event) => {
        event.preventDefault();
        setInvalid(true);
      }}
    >
      <div
        className={
          segmented ? "ui-segments" : tiles ? "ui-tiles" : "ui-options"
        }
      >
        {options.map((option) => (
          <label key={option.value} className="ui-choice">
            <input
              type={type}
              name={name ?? (type === "radio" ? group : undefined)}
              form={props.form}
              checked={selected.includes(option.value)}
              value={option.value}
              aria-label={option.content != null ? option.label : undefined}
              disabled={option.disabled}
              required={
                !option.disabled && (type === "radio" ? required : missing)
              }
              onChange={(event) => {
                setInvalid(false);
                onPick(option.value, event.currentTarget.checked);
              }}
            />
            <span>{option.content ?? option.label}</span>
          </label>
        ))}
      </div>
    </Fieldset>
  );
}

function SingleChoice({
  value,
  defaultValue,
  onValueChange,
  ref,
  ...props
}: SingleProps & { segmented?: boolean }) {
  const node = useControlRef(ref);
  const [current, change] = useChoice(
    node,
    { value, defaultValue, onValueChange },
    "",
  );
  return (
    <Choices
      {...props}
      ref={node}
      type="radio"
      selected={[current]}
      onPick={change}
    />
  );
}

export function RadioGroup(props: SingleProps) {
  return <SingleChoice {...props} />;
}

export function Segmented(props: Omit<SingleProps, "tiles">) {
  return <SingleChoice {...props} segmented />;
}

export function CheckboxGroup({
  value,
  defaultValue,
  onValueChange,
  ref,
  ...props
}: MultipleProps) {
  const node = useControlRef(ref);
  const [selected, change] = useChoice<readonly string[]>(
    node,
    {
      value,
      defaultValue,
      onValueChange: (next) => onValueChange?.([...next]),
    },
    [],
  );
  return (
    <Choices
      {...props}
      type="checkbox"
      selected={selected}
      ref={node}
      onPick={(value, checked) =>
        change(
          checked
            ? [...selected, value]
            : selected.filter((item) => item !== value),
        )
      }
    />
  );
}
