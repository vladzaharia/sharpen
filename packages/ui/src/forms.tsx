import { Select as BaseSelect } from "@base-ui/react/select";
import { Calendar, Check, ChevronDown, CircleAlert, Clock } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { nameFocusGuards } from "./focus-guards.js";
import {
  answersSave,
  focusInvalidControl,
  revealFieldError,
  sent,
  stillThere,
  watchSaves,
} from "./form-focus.js";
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

/** What an empty date or time asks for. */
const WANTS: Record<string, { word: string; Sign: typeof Clock } | undefined> =
  {
    date: { word: "Date", Sign: Calendar },
    time: { word: "Time", Sign: Clock },
    "datetime-local": { word: "Date and time", Sign: Calendar },
  };

/** A labelled control with an optional unit suffix and an inline error. */
export function Field({
  label,
  children,
  className = "",
  error,
  suffix,
  hint,
}: {
  label: string | ReactElement;
  children: FieldChild;
  className?: string;
  error?: string | null;
  suffix?: ReactNode;
  /** What helps to fill it in, or who sees it. */
  hint?: ReactNode;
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
  // A refusal that arrives while the person is on the field is said aloud.
  // Elsewhere, taking them to the field says it.
  const alert = useMemo(
    () =>
      !!error &&
      typeof document !== "undefined" &&
      !!field.current?.contains(document.activeElement),
    [error],
  );
  // A refused save: focus goes to the first fault of the form that was sent,
  // or, without a `Form`, of what stands around the button.
  useLayoutEffect(watchSaves, []);
  useLayoutEffect(() => {
    if (!error) return;
    const control = field.current?.querySelector("label")?.control;
    if (!control) return;
    const form = (control as NativeField).form;
    if (form?.hasAttribute("data-sent")) {
      const here = stillThere(form);
      if (here && form.querySelector('[aria-invalid="true"]') !== control)
        return;
      form.removeAttribute("data-sent");
      // They went on to something else: the save is behind them.
      if (!here) return;
    } else if (!answersSave(control)) return;
    if (document.activeElement !== control) focusInvalidControl(control);
  }, [error]);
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
      hint ? `${id}-hint` : "",
      message ? `${id}-error` : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const control = cloneElement(children, {
    id,
    "aria-invalid": message ? true : children.props["aria-invalid"],
    "aria-describedby": describedBy,
  });
  // Safari on a phone draws an empty date or time as a blank box.
  const wants = WANTS[(children.props as { type?: string }).type ?? ""];
  const [empty, setEmpty] = useState(() => {
    const { value, defaultValue } = children.props as ComponentProps<"input">;
    return !(value ?? defaultValue);
  });
  // A picker, a caller or a reset can change what the input holds.
  useLayoutEffect(() => {
    if (!wants) return;
    const input = field.current?.querySelector("input");
    if (!input) return;
    setEmpty(!input.value);
    return onFormReset(input.form, () => setEmpty(true));
  });
  const held = wants ? (
    <div className="field-inside" data-empty={empty || undefined}>
      {control}
      <span className="field-wants" aria-hidden>
        <wants.Sign size={16} />
        {wants.word}
      </span>
    </div>
  ) : (
    control
  );
  return (
    <div
      ref={field}
      className={`field ${className}`}
      onInvalidCapture={report}
      onInput={(event) => {
        if (wants) setEmpty(!(event.target as HTMLInputElement).value);
        refresh(event);
      }}
      onChange={refresh}
    >
      <label htmlFor={id}>{label}</label>
      {suffix ? (
        <div className="field-control">
          {held}
          <span className="field-suffix" id={`${id}-suffix`}>
            {suffix}
          </span>
        </div>
      ) : (
        held
      )}
      {hint && (
        <p className="field-hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {message && (
        <p
          className="field-error"
          id={`${id}-error`}
          role={alert ? "alert" : undefined}
        >
          <CircleAlert size={15} aria-hidden />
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
  onInput,
  onReset,
  ...props
}: ComponentProps<"form">) {
  return (
    <form
      {...props}
      noValidate={noValidate}
      onInput={(event) => {
        // Edited again: a later fault is no longer the answer to this save.
        event.currentTarget.removeAttribute("data-sent");
        onInput?.(event);
      }}
      onReset={(event) => {
        event.currentTarget.removeAttribute("data-sent");
        onReset?.(event);
      }}
      onSubmit={(event) => {
        const form = event.currentTarget;
        // What a closed Reveal holds is not asked for. `checkValidity` also
        // tells each field to show what is wrong with it.
        const faults = [...form.elements].filter(
          (control) =>
            !control.closest(".ui-reveal[hidden], [inert]") &&
            !(control as NativeField).checkValidity(),
        );
        if (faults.length) {
          event.preventDefault();
          for (const control of faults) {
            // A select's own input is hidden: its trigger takes the focus.
            const shown =
              control
                .closest(".field")
                ?.querySelector(":scope > .select-trigger") ?? control;
            if (shown instanceof HTMLElement && focusInvalidControl(shown))
              break;
          }
          return;
        }
        sent(form, (event.nativeEvent as SubmitEvent).submitter);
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

/** Where the head of the sheet around a field ends: an open list stays below. */
function headEnd(trigger: Element | null) {
  const head = trigger
    ?.closest(".sheet, .modal")
    ?.querySelector(".layer-heading");
  return head ? Math.ceil(head.getBoundingClientRect().bottom) + 4 : 8;
}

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
  error,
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
  /** What a save said against the choice; the caller takes it away with the next one. */
  error?: string | null;
  className?: string;
}) {
  const id = useId();
  const [head, setHead] = useState(8);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  // A required choice that was not made says so after a save, as a Field does.
  const [invalid, setInvalid] = useState(false);
  const message = error || (invalid && !value ? "Required." : null);
  return (
    <div
      className={`field ${className}`}
      onInvalidCapture={(event) => {
        event.preventDefault();
        setInvalid(true);
      }}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users reach the trigger directly; the label only forwards pointer clicks. */}
      <label
        id={`${id}-label`}
        htmlFor={id}
        className={hideLabel ? "sr-only" : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (disabled) return;
          trigger.current?.focus();
          setHead(headEnd(trigger.current));
          setOpen(true);
        }}
      >
        {label}
      </label>
      <BaseSelect.Root
        value={value}
        onValueChange={(next) => {
          setInvalid(false);
          onValueChange(next ?? "");
        }}
        open={open}
        onOpenChange={(next) => {
          if (next) setHead(headEnd(trigger.current));
          setOpen(next);
        }}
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
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-error` : undefined}
        >
          {renderValue ? (
            renderValue(value)
          ) : (
            <span>
              {selected?.content ?? selected?.label ?? empty ?? label}
            </span>
          )}
          <BaseSelect.Icon>
            <ChevronDown size={16} strokeWidth={3} aria-hidden />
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
            collisionPadding={{ top: head, right: 8, bottom: 8, left: 8 }}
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
                      <Check size={18} strokeWidth={3} aria-hidden />
                    </BaseSelect.ItemIndicator>
                  </BaseSelect.Item>
                ))}
              </BaseSelect.List>
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
      {message && (
        <p className="field-error" id={`${id}-error`}>
          <CircleAlert size={15} aria-hidden />
          {message}
        </p>
      )}
    </div>
  );
}
