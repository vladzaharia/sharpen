import type { ReactNode, Ref } from "react";
import { clockIssue, plainDate } from "./date-values.js";
import { Field } from "./forms.js";

type FieldOptions = {
  label: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  timeZone?: string;
  /** What stands at the field's end, such as a time zone. */
  suffix?: ReactNode;
};
type LocalProps = FieldOptions & {
  value: string;
  onValueChange: (value: string) => void;
  name?: string;
  min?: string;
  max?: string;
  autoComplete?: string;
  inputRef?: Ref<HTMLInputElement>;
  tour?: string;
} & (
    | { type?: "date"; unavailableDates?: readonly string[] }
    | { type: "time"; date?: string }
  );

function issue(props: LocalProps) {
  const { value, timeZone } = props;
  if (props.error) return props.error;
  if (!value) return "";
  if (props.type === "time") {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
      return "Choose a time to the minute.";
    return props.date ? clockIssue(props.date, value, timeZone) : "";
  }
  if (!plainDate(value)) return "Choose a valid date.";
  if (props.unavailableDates?.includes(value))
    return "Choose an available day.";
  return "";
}

/** Keep native constraint validation in sync with linked dates. */
export function DateField(props: LocalProps) {
  const {
    label,
    value,
    onValueChange,
    name,
    required,
    disabled,
    min,
    max,
    type = "date",
    autoComplete,
    inputRef,
  } = props;
  const problem = issue(props);
  // A caller's error for a clock reading that does not exist says less than ours.
  const error =
    props.error && props.type === "time" && props.date
      ? clockIssue(props.date, value, props.timeZone) || props.error
      : props.error;
  return (
    <Field
      label={label}
      error={error}
      suffix={props.suffix}
      className="ui-date-field"
    >
      <input
        ref={(node) => {
          node?.setCustomValidity(problem);
          if (typeof inputRef === "function") return inputRef(node);
          if (inputRef) inputRef.current = node;
        }}
        type={type}
        name={name}
        data-tour={props.tour}
        value={value}
        min={min}
        max={max}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        onChange={(event) => onValueChange(event.currentTarget.value)}
      />
    </Field>
  );
}

export type LocalDateTime = { date: string; time: string };

/** Native datetime-local fields can clip the time at large text sizes. Keep
 * each part editable and require its partner once a user enters either one. */
export function DateTimeField({
  label,
  value,
  onValueChange,
  names,
  required,
  disabled,
  error,
  timeZone,
  dateLabel = "Date",
  timeLabel = "Time",
}: FieldOptions & {
  value: LocalDateTime;
  onValueChange: (value: LocalDateTime) => void;
  names?: LocalDateTime;
  dateLabel?: string;
  timeLabel?: string;
}) {
  return (
    <fieldset className="ui-date-time" disabled={disabled}>
      <legend>{label}</legend>
      <div className="form-grid ui-local-pair">
        <DateField
          label={dateLabel}
          name={names?.date}
          value={value.date}
          onValueChange={(date) => onValueChange({ ...value, date })}
          required={required || !!value.time}
        />
        <DateField
          type="time"
          label={timeLabel}
          name={names?.time}
          value={value.time}
          onValueChange={(time) => onValueChange({ ...value, time })}
          required={required || !!value.date}
          date={value.date}
          timeZone={timeZone}
          error={error}
        />
      </div>
    </fieldset>
  );
}
