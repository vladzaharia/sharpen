import { CalendarDays } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "./buttons.js";
import { Calendar, type CalendarSettings } from "./calendar-grid.js";
import { DateField } from "./date-field.js";
import {
  type DateChoice,
  type DateRange,
  plainDate,
  rangeIssue,
  unavailable,
} from "./date-values.js";
import { Modal } from "./layers.js";

type PickerProps = CalendarSettings &
  DateChoice & {
    required?: boolean;
  } & (
    | { mode?: "single"; name?: string }
    | {
        mode: "range";
        names?: DateRange;
        startLabel?: string;
        endLabel?: string;
      }
  );

/** Native fields remain editable. The range dialog commits both endpoints together. */
export function DatePicker(props: PickerProps) {
  const {
    label,
    required,
    disabled,
    min,
    max,
    unavailableDates,
    locale,
    initialDate,
    timeZone,
    firstDayOfWeek,
  } = props;
  const [draft, setDraft] = useState<DateRange | null>(null);
  const focus = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled) setDraft(null);
  }, [disabled]);
  const field = { min, max, required, disabled, unavailableDates };
  const settings = {
    label,
    min,
    max,
    unavailableDates,
    locale,
    timeZone,
    firstDayOfWeek,
    initialFocus: focus,
  };
  const available = (day: string) =>
    !!plainDate(day) && !unavailable(day, props);
  const complete =
    draft &&
    available(draft.start) &&
    available(draft.end) &&
    !rangeIssue(draft, props);

  function open() {
    const dates =
      props.mode === "range" ? props.value : { start: props.value, end: "" };
    const start = available(dates.start) ? dates.start : "";
    const end =
      start && available(dates.end) && !rangeIssue(dates, props)
        ? dates.end
        : "";
    setDraft({ start, end });
  }

  function apply() {
    if (props.mode !== "range" || !draft || !complete || disabled) return;
    props.onValueChange(draft);
    setDraft(null);
  }

  const anchor = props.mode === "range" ? props.value.start : props.value;
  const month = plainDate(anchor) ? anchor : initialDate;
  const dateText = (value: string) =>
    plainDate(value)?.toLocaleString(locale ?? "en-US", {
      month: "short",
      day: "numeric",
      year:
        draft?.start.slice(0, 4) === draft?.end.slice(0, 4)
          ? undefined
          : "numeric",
    });
  return (
    <div className="ui-date-entry">
      <div
        className="ui-date-picker"
        data-range={props.mode === "range" || undefined}
      >
        {props.mode === "range" ? (
          <>
            <DateField
              {...field}
              label={props.startLabel ?? "Start date"}
              name={props.names?.start}
              value={props.value.start}
              required={required || !!props.value.end}
              onValueChange={(start) =>
                props.onValueChange({ ...props.value, start })
              }
            />
            <DateField
              {...field}
              label={props.endLabel ?? "End date"}
              name={props.names?.end}
              value={props.value.end}
              error={rangeIssue(props.value, props)}
              required={required || !!props.value.start}
              onValueChange={(end) =>
                props.onValueChange({ ...props.value, end })
              }
            />
          </>
        ) : (
          <DateField
            {...field}
            label={label}
            name={props.name}
            value={props.value}
            onValueChange={props.onValueChange}
          />
        )}
        <IconButton
          label={`Calendar for ${label}`}
          onClick={open}
          disabled={disabled}
          aria-haspopup="dialog"
        >
          <CalendarDays size={20} aria-hidden />
        </IconButton>
      </div>
      {draft && !disabled && (
        <Modal
          className="ui-picker-modal"
          title={label}
          initialFocus={focus}
          onClose={() => setDraft(null)}
          footer={
            props.mode === "range" ? (
              <>
                <Button onClick={() => setDraft(null)}>Cancel</Button>
                <Button
                  variant="primary"
                  aria-disabled={!complete}
                  onClick={apply}
                >
                  Apply<span className="sr-only"> dates</span>
                </Button>
              </>
            ) : undefined
          }
        >
          {props.mode === "range" ? (
            <>
              <Calendar
                {...settings}
                initialDate={month}
                mode="range"
                value={draft}
                onValueChange={setDraft}
              />
              <output className="ui-date-status">
                {draft.start
                  ? draft.end
                    ? `${dateText(draft.start)} – ${dateText(draft.end)}`
                    : `From ${dateText(draft.start)}`
                  : "No dates selected"}
              </output>
            </>
          ) : (
            <Calendar
              {...settings}
              initialDate={month}
              value={draft.start}
              onValueChange={(date) => {
                props.onValueChange(date);
                setDraft(null);
              }}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
