import { CircleAlert } from "lucide-react";
import { type ComponentProps, useId, useLayoutEffect, useState } from "react";
import { Field, type SelectOption } from "./forms.js";
import { useChoice, useControlRef, useFormReset } from "./input-state.js";
import { InFlight } from "./states.js";
import { toast } from "./toast.js";

export type ChoiceOption = SelectOption & { disabled?: boolean };

type Label = {
  /** Why it cannot be used now. It keeps its name and focus; a press says this. */
  blocked?: string;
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
  blocked,
  "aria-describedby": describedBy,
  ...props
}: Label & ComponentProps<"fieldset">) {
  const issue = useId();
  const reason = useId();
  return (
    <fieldset
      {...props}
      className={`ui-fieldset ${className}`}
      aria-invalid={error ? true : props["aria-invalid"]}
      data-blocked={blocked ? "" : undefined}
      aria-describedby={
        [describedBy, error && issue, blocked && reason]
          .filter(Boolean)
          .join(" ") || undefined
      }
      onClickCapture={(event) => {
        if (!blocked) return props.onClickCapture?.(event);
        event.preventDefault();
        event.stopPropagation();
        toast(blocked, "neutral", "blocked");
      }}
      onChangeCapture={(event) => {
        if (blocked) event.stopPropagation();
        else props.onChangeCapture?.(event);
      }}
    >
      <legend className={hideLabel ? "sr-only" : undefined}>{label}</legend>
      {children}
      {blocked && (
        <span className="sr-only" id={reason}>
          {blocked}
        </span>
      )}
      {error && (
        <p className="field-error" id={issue}>
          <CircleAlert size={15} aria-hidden />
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
  blocked,
  indeterminate,
  onCheckedChange,
  onClick,
  onChange,
  ref,
  ...input
}: Omit<CheckProps, keyof Label> & {
  kind: "switch" | "checkbox";
  blocked?: string;
  pending?: boolean;
  indeterminate?: boolean;
}) {
  const node = useControlRef(ref);
  const reason = useId();
  const locked = pending || !!blocked;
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
      aria-disabled={locked || input["aria-disabled"]}
      aria-describedby={
        [input["aria-describedby"], blocked && reason]
          .filter(Boolean)
          .join(" ") || undefined
      }
      onClick={(event) => {
        if (locked) {
          event.preventDefault();
          event.stopPropagation();
          if (blocked) toast(blocked, "neutral", "blocked");
        } else onClick?.(event);
      }}
      onChange={(event) => {
        if (locked) {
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
  const said = blocked && (
    <span className="sr-only" id={reason}>
      {blocked}
    </span>
  );
  if (kind === "checkbox")
    return (
      <>
        {control}
        {said}
      </>
    );
  return (
    <span className="ui-switch">
      {control}
      <span className="ui-switch__track" aria-hidden>
        <span>{pending && <InFlight>{null}</InFlight>}</span>
      </span>
      {said}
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
