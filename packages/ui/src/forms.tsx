import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { nameFocusGuards } from "./focus-guards.js";
import { focusInvalidControl, revealFieldError } from "./form-focus.js";
import { onFormReset } from "./input-state.js";

type FieldChild = ReactElement<{
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}>;

type NativeField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function validityMessage(control: NativeField) {
  const { validity } = control;
  const custom = control.dataset.invalid;
  if (custom && !validity.valueMissing) return custom;
  if (validity.valueMissing) return "Required.";
  if (validity.rangeUnderflow && "min" in control)
    return `Minimum ${control.min}.`;
  if (validity.rangeOverflow && "max" in control)
    return `Maximum ${control.max}.`;
  if (validity.tooShort && "minLength" in control)
    return `At least ${control.minLength} characters.`;
  if (validity.tooLong && "maxLength" in control)
    return `At most ${control.maxLength} characters.`;
  if (validity.stepMismatch || validity.badInput) return "Invalid value.";
  if (validity.typeMismatch || validity.patternMismatch)
    return "Invalid format.";
  return control.validationMessage;
}

/** A labelled control with an optional unit suffix and an inline error. */
export function Field({
  label,
  children,
  className = "",
  error,
  suffix,
}: {
  label: string | ReactElement;
  children: FieldChild;
  className?: string;
  error?: string | null;
  suffix?: ReactNode;
}) {
  const generated = useId();
  const id = children.props.id || generated;
  const [invalid, setInvalid] = useState<string | null>(null);
  function report(event: SyntheticEvent) {
    const control = event.target as NativeField;
    if (control.id !== id) return;
    event.preventDefault();
    setInvalid(validityMessage(control));
  }
  // Batch the error update with the child's onChange. A native listener can
  // render the previous controlled value before React reads the first edit.
  function refresh(event: SyntheticEvent) {
    const control = event.target as NativeField;
    if (control.id !== id || invalid === null) return;
    // A native edit can look valid before React applies the new constraints.
    // The layout check below retires the error once the edit is committed.
    setInvalid(control.validity.valid ? "" : validityMessage(control));
  }
  const message = error || invalid;
  const field = useRef<HTMLDivElement>(null);
  // A picker or a linked field can update a controlled value or its constraints
  // without an input event. Refresh only an error already shown after submit.
  useLayoutEffect(() => {
    if (invalid === null) return;
    const control = field.current?.querySelector("label")?.control;
    if (
      !(
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      )
    )
      return;
    const next =
      !control.willValidate || control.validity.valid
        ? null
        : validityMessage(control);
    if (next !== invalid) setInvalid(next);
    if (next !== null) return onFormReset(control.form, () => setInvalid(null));
  });
  // The input can already have focus when its validation or server error
  // arrives. An update on a different field must leave focus alone.
  useLayoutEffect(() => {
    if (!message) return;
    const active = document.activeElement;
    if (active && field.current?.contains(active)) revealFieldError(active);
  }, [message]);
  const describedBy =
    [
      children.props["aria-describedby"],
      suffix ? `${id}-suffix` : "",
      message ? `${id}-error` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const control = cloneElement(children, {
    id,
    "aria-invalid": message ? true : children.props["aria-invalid"],
    "aria-describedby": describedBy,
  });
  return (
    <div
      ref={field}
      className={`field ${className}`}
      onInvalidCapture={report}
      onInput={refresh}
      onChange={refresh}
    >
      <label htmlFor={id}>{label}</label>
      {suffix ? (
        <div className="field-control">
          {control}
          <span className="field-suffix" id={`${id}-suffix`}>
            {suffix}
          </span>
        </div>
      ) : (
        control
      )}
      {message && (
        <p className="field-error" id={`${id}-error`}>
          {message}
        </p>
      )}
    </div>
  );
}

/**
 * A form with native bubbles off. Invalid controls report inline through
 * Field, and the first one takes focus.
 */
export function Form({
  onSubmit,
  noValidate = true,
  ...props
}: ComponentProps<"form">) {
  return (
    <form
      {...props}
      noValidate={noValidate}
      onSubmit={(event) => {
        const form = event.currentTarget;
        if (!form.checkValidity()) {
          event.preventDefault();
          for (const control of form.elements)
            if (
              control instanceof HTMLElement &&
              control.matches(
                "input:invalid, select:invalid, textarea:invalid",
              ) &&
              focusInvalidControl(control)
            )
              break;
          return;
        }
        onSubmit?.(event);
      }}
    />
  );
}

export function Options({
  options,
  empty,
  ...props
}: ComponentProps<"select"> & {
  options: readonly { id: string; name: string }[];
  empty?: string;
}) {
  return (
    <select {...props}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

export type SelectOption = {
  value: string;
  label: string;
  content?: ReactNode;
};

/**
 * One custom select: a real label, a trigger the height of every control,
 * and a list that opens below the trigger, aligned to its start.
 */
export function SelectField({
  label,
  hideLabel = false,
  options,
  value,
  onValueChange,
  renderValue,
  name,
  required,
  disabled,
  empty,
  className = "",
}: {
  label: string;
  hideLabel?: boolean;
  options: readonly SelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  renderValue?: (value: string) => ReactNode;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  empty?: string;
  className?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  return (
    <div className={`field ${className}`}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users reach the trigger directly; the label only forwards pointer clicks. */}
      <label
        id={`${id}-label`}
        htmlFor={id}
        className={hideLabel ? "sr-only" : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (disabled) return;
          trigger.current?.focus();
          setOpen(true);
        }}
      >
        {label}
      </label>
      <BaseSelect.Root
        value={value}
        onValueChange={(next) => onValueChange(next ?? "")}
        open={open}
        onOpenChange={setOpen}
        name={name}
        required={required}
        disabled={disabled}
      >
        <BaseSelect.Trigger
          ref={trigger}
          id={id}
          className="select-trigger"
          aria-labelledby={`${id}-label`}
          aria-required={required}
        >
          {renderValue ? (
            renderValue(value)
          ) : (
            <span>
              {selected?.content ?? selected?.label ?? empty ?? label}
            </span>
          )}
          <BaseSelect.Icon>
            <ChevronDown size={16} aria-hidden />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>
        <BaseSelect.Portal
          role={open ? "region" : undefined}
          aria-label={open ? `${label} choices` : undefined}
        >
          <BaseSelect.Positioner
            className="select-positioner"
            side="bottom"
            align="start"
            alignItemWithTrigger={false}
            sideOffset={4}
          >
            <BaseSelect.Popup
              className="select-popup"
              ref={(popup) =>
                nameFocusGuards(popup, `Return to ${label}`, trigger.current)
              }
            >
              <BaseSelect.List>
                {!required && empty !== undefined && (
                  <BaseSelect.Item
                    value=""
                    label={empty}
                    className="select-item"
                  >
                    <BaseSelect.ItemText>{empty}</BaseSelect.ItemText>
                  </BaseSelect.Item>
                )}
                {options.map((option) => (
                  <BaseSelect.Item
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    className="select-item"
                  >
                    <BaseSelect.ItemText>
                      {option.content ?? option.label}
                    </BaseSelect.ItemText>
                    <BaseSelect.ItemIndicator>
                      <Check size={15} aria-hidden />
                    </BaseSelect.ItemIndicator>
                  </BaseSelect.Item>
                ))}
              </BaseSelect.List>
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
    </div>
  );
}
