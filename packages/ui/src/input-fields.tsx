import { Minus, Plus, Search, X } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useState,
} from "react";
import { IconButton } from "./buttons.js";
import { Field } from "./forms.js";
import { useControlRef, useFormReset } from "./input-state.js";

type Label = { label: string; error?: string | null; hideLabel?: boolean };
type NativeInput = Omit<ComponentProps<"input">, "children" | "type">;
type TextType =
  | "text"
  | "email"
  | "url"
  | "tel"
  | "password"
  | "date"
  | "time"
  | "datetime-local"
  | "month"
  | "week";

export function TextField({
  label,
  error,
  hideLabel,
  type = "text",
  hint,
  suffix,
  ...input
}: Label &
  NativeInput & { type?: TextType; hint?: ReactNode; suffix?: ReactNode }) {
  return (
    <Field
      label={label}
      error={error}
      hint={hint}
      suffix={suffix}
      className={hideLabel ? "ui-label-hidden" : ""}
    >
      <input type={type} {...input} />
    </Field>
  );
}

type Parts = {
  start?: ReactNode;
  end?: ReactNode;
  children: ReactElement<
    Pick<NativeInput, "id" | "aria-describedby" | "aria-invalid">
  >;
};

/** Forward Field's label and validation to the actual input, never the row. */
function Adorned({
  start,
  end,
  children,
  ...attributes
}: Parts & Pick<NativeInput, "id" | "aria-describedby" | "aria-invalid">) {
  const describedBy = [
    typeof start === "string" && `${attributes.id}-start`,
    attributes["aria-describedby"],
    typeof end === "string" && `${attributes.id}-end`,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="ui-input-row">
      {start != null && (
        <span className="ui-addon" id={`${attributes.id}-start`}>
          {start}
        </span>
      )}
      {cloneElement(children, {
        ...attributes,
        "aria-describedby": describedBy || undefined,
      })}
      {end != null && (
        <span className="ui-addon" id={`${attributes.id}-end`}>
          {end}
        </span>
      )}
    </div>
  );
}

export function InputGroup({
  label,
  hideLabel,
  error,
  children,
  className = "",
  ...parts
}: Label & Parts & { className?: string }) {
  return (
    <Field
      label={label}
      error={error}
      className={`${hideLabel ? "ui-label-hidden" : ""} ${className}`}
    >
      <Adorned
        {...parts}
        id={children.props.id}
        aria-describedby={children.props["aria-describedby"]}
        aria-invalid={children.props["aria-invalid"]}
      >
        {children}
      </Adorned>
    </Field>
  );
}

function sizeTextarea(text: HTMLTextAreaElement) {
  text.style.height = "auto";
  if (text.scrollHeight <= text.clientHeight) return;
  const frame = text.offsetHeight - text.clientHeight;
  text.style.height = `${text.scrollHeight + frame}px`;
}

export function TextArea({
  label,
  hint,
  error,
  hideLabel,
  grow = false,
  ref,
  onInput,
  ...input
}: Label & ComponentProps<"textarea"> & { grow?: boolean; hint?: ReactNode }) {
  const node = useControlRef(ref);
  useLayoutEffect(() => {
    const text = node.current;
    if (!text || !grow) return;
    const initial = text.style.height;
    let width = text.clientWidth;
    const label = text.labels[0];
    const observer = new ResizeObserver((entries) => {
      if (
        width === text.clientWidth &&
        entries.every((entry) => entry.target === text)
      )
        return;
      width = text.clientWidth;
      sizeTextarea(text);
    });
    observer.observe(text);
    // Text zoom can change the number of lines without changing the width.
    if (label) observer.observe(label);
    return () => {
      observer.disconnect();
      text.style.height = initial;
    };
  }, [node, grow]);
  // A field resized under someone writing at its end keeps that line in view.
  useLayoutEffect(() => {
    const text = node.current;
    if (!text) return;
    const observer = new ResizeObserver(() => {
      if (
        document.activeElement === text &&
        text.selectionStart === text.value.length
      )
        text.scrollTop = text.scrollHeight;
    });
    observer.observe(text);
    return () => observer.disconnect();
  }, [node]);
  useLayoutEffect(() => {
    if (node.current && grow) sizeTextarea(node.current);
  });
  useFormReset(node, () => {
    if (node.current && grow) sizeTextarea(node.current);
  });
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      className={hideLabel ? "ui-label-hidden" : ""}
    >
      <textarea
        {...input}
        ref={node}
        data-grow={grow || undefined}
        onInput={(event) => {
          onInput?.(event);
          if (grow) sizeTextarea(event.currentTarget);
        }}
      />
    </Field>
  );
}

/** Read the browser's actual value after typing, a prop change or form reset.
 * Native range and number inputs sanitize values differently from text. */
function useReading(input: NativeInput, initial = "") {
  const node = useControlRef(input.ref);
  const [value, setValue] = useState(
    String(input.value ?? input.defaultValue ?? initial),
  );
  function read() {
    if (node.current) setValue(node.current.value);
  }
  useLayoutEffect(read);
  useFormReset(node, read);
  return {
    value,
    control: {
      ...input,
      ref: node,
      onChange: (event) => {
        setValue(event.currentTarget.value);
        input.onChange?.(event);
      },
    } satisfies NativeInput,
  };
}

/** The built-in editing methods don't dispatch input. Notify the same React
 * and native form listeners as a keyboard edit, exactly once if it changed. */
function edit(
  input: HTMLInputElement | null,
  change: (field: HTMLInputElement) => void,
) {
  if (!input || input.matches(":disabled") || input.readOnly) return;
  const before = input.value;
  change(input);
  if (input.value !== before)
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

export function SearchField({
  label,
  hideLabel,
  error,
  onKeyDown,
  ...input
}: Label & NativeInput) {
  const { value, control } = useReading(input);
  const clear = () => {
    edit(control.ref.current, (field) =>
      field.setRangeText("", 0, field.value.length),
    );
    control.ref.current?.focus();
  };
  return (
    <InputGroup
      label={label}
      hideLabel={hideLabel}
      error={error}
      className="ui-search"
      start={<Search size={20} aria-hidden />}
      end={
        value ? (
          <IconButton
            label={`Clear ${label}`}
            variant="quiet"
            disabled={input.disabled || input.readOnly}
            onClick={clear}
          >
            <X size={20} aria-hidden />
          </IconButton>
        ) : undefined
      }
    >
      <input
        type="search"
        enterKeyHint="search"
        {...control}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (
            event.key !== "Escape" ||
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            !value ||
            input.readOnly
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }}
      />
    </InputGroup>
  );
}

export function NumberField({
  label,
  hideLabel,
  error,
  inputMode = "decimal",
  ...input
}: Label & NativeInput) {
  const { value, control } = useReading(input);
  const locked = input.disabled || input.readOnly;
  const stepper = (up: boolean) => {
    const bound = up ? input.max : input.min;
    // An empty field that may stay empty ("None") has nothing to step down.
    const atLimit =
      value === ""
        ? !up && !input.required && input.placeholder !== undefined
        : bound !== undefined &&
          (up
            ? Number(value) >= Number(bound)
            : Number(value) <= Number(bound));
    return (
      <IconButton
        label={`${up ? "Increase" : "Decrease"} ${label}`}
        disabled={locked}
        aria-disabled={atLimit || undefined}
        onClick={
          atLimit
            ? undefined
            : () =>
                edit(control.ref.current, (field) => {
                  if (field.validity.badInput) return;
                  if (up) field.stepUp();
                  else field.stepDown();
                })
        }
      >
        {up ? <Plus size={18} aria-hidden /> : <Minus size={18} aria-hidden />}
      </IconButton>
    );
  };
  const steps = input.step !== "any";
  return (
    <InputGroup
      label={label}
      error={error}
      hideLabel={hideLabel}
      className="ui-number"
      start={steps ? stepper(false) : undefined}
      end={steps ? stepper(true) : undefined}
    >
      <input type="number" inputMode={inputMode} {...control} />
    </InputGroup>
  );
}
