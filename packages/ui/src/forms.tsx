import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { nameFocusGuards } from "./focus-guards.js";

type FieldChild = ReactElement<{
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}>;

function validityMessage(control: HTMLInputElement) {
  const { validity } = control;
  const custom = control.dataset.invalid;
  if (custom && !validity.valueMissing) return custom;
  if (validity.valueMissing) return "Required.";
  if (validity.rangeUnderflow) return `Minimum ${control.min}.`;
  if (validity.rangeOverflow) return `Maximum ${control.max}.`;
  if (validity.tooShort) return `At least ${control.minLength} characters.`;
  if (validity.tooLong) return `At most ${control.maxLength} characters.`;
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
  label: string;
  children: FieldChild;
  className?: string;
  error?: string | null;
  suffix?: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [invalid, setInvalid] = useState("");
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    function report(event: Event) {
      const control = event.target as HTMLInputElement;
      if (control.id !== id) return;
      event.preventDefault();
      setInvalid(validityMessage(control));
    }
    function refresh(event: Event) {
      const control = event.target as HTMLInputElement;
      if (control.id !== id) return;
      const message = control.validity.valid ? "" : validityMessage(control);
      // Edits can change the reason for an error, but only validation starts one.
      setInvalid((shown) => (shown ? message : ""));
    }
    node.addEventListener("invalid", report, true);
    node.addEventListener("input", refresh);
    node.addEventListener("change", refresh);
    return () => {
      node.removeEventListener("invalid", report, true);
      node.removeEventListener("input", refresh);
      node.removeEventListener("change", refresh);
    };
  }, [id]);
  const message = error || invalid;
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
    <div className={`field ${className}`} ref={root}>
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
          const first = form.querySelector<HTMLElement>(
            ":is(input, select, textarea):invalid",
          );
          first?.focus();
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
