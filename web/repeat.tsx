import { Temporal } from "@js-temporal/polyfill";
import {
  addCalendarDays,
  type Frequency,
  type RepeatRule,
} from "../src/recurrence";
import { Field } from "./ui";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const units = {
  daily: "days",
  weekly: "weeks",
  monthly: "months",
  yearly: "years",
};
export function RepeatFields({
  rule,
  compact,
  onChange,
  date,
}: {
  rule?: RepeatRule;
  compact?: boolean;
  onChange: (rule: RepeatRule | undefined) => void;
  date: string;
}) {
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? Temporal.PlainDate.from(date)
    : undefined;
  return (
    <div className="repeat-fields">
      <Field label="Repeat" className={rule ? "" : "wide"}>
        <select
          name="frequency"
          value={rule?.frequency ?? ""}
          onChange={(e) => {
            const frequency = e.target.value as Frequency;
            onChange(
              frequency
                ? {
                    frequency,
                    interval: 1,
                    weekdays: [anchor?.dayOfWeek ?? 1],
                    monthly: "date",
                    end: { kind: "never" },
                  }
                : undefined,
            );
          }}
        >
          <option value="">{compact ? "Once" : "Does not repeat"}</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </select>
      </Field>
      {rule && (
        <>
          <Field
            label="Every"
            suffix={
              rule.interval === 1
                ? units[rule.frequency].slice(0, -1)
                : units[rule.frequency]
            }
          >
            <input
              type="number"
              name="interval"
              min="1"
              max="99"
              required
              value={rule.interval || ""}
              onChange={(e) =>
                onChange({ ...rule, interval: Number(e.target.value) })
              }
            />
          </Field>
          {rule.frequency === "monthly" && (
            <Field label="On" className="wide">
              <select
                value={rule.monthly}
                onChange={(e) =>
                  onChange({
                    ...rule,
                    monthly: e.target.value === "weekday" ? "weekday" : "date",
                  })
                }
              >
                <option value="date">Same day of the month</option>
                <option value="weekday">Same weekday of the month</option>
              </select>
            </Field>
          )}
          {rule.frequency === "weekly" && (
            <fieldset className="repeat-days">
              <legend>On</legend>
              {days.map((day, i) => (
                <label key={day}>
                  <input
                    type="checkbox"
                    checked={rule.weekdays?.includes(i + 1) ?? false}
                    onChange={(e) =>
                      onChange({
                        ...rule,
                        weekdays: e.target.checked
                          ? [...(rule.weekdays ?? []), i + 1]
                          : rule.weekdays?.filter((d) => d !== i + 1),
                      })
                    }
                  />
                  {day}
                </label>
              ))}
            </fieldset>
          )}
          <Field
            label="Ends"
            className={rule.end.kind === "never" ? "wide" : ""}
          >
            <select
              value={rule.end.kind}
              onChange={(e) =>
                onChange({
                  ...rule,
                  end:
                    e.target.value === "count"
                      ? { kind: "count", count: 4 }
                      : e.target.value === "date"
                        ? {
                            kind: "date",
                            date: date ? addCalendarDays(date, 28) : "",
                          }
                        : { kind: "never" },
                })
              }
            >
              <option value="never">Never</option>
              <option value="date">On date</option>
              <option value="count">After</option>
            </select>
          </Field>
          {rule.end.kind === "date" && (
            <Field label="Until">
              <input
                type="date"
                value={rule.end.date}
                min={date}
                required
                onChange={(e) =>
                  onChange({
                    ...rule,
                    end: { kind: "date", date: e.target.value },
                  })
                }
              />
            </Field>
          )}
          {rule.end.kind === "count" && (
            <Field
              label="Total"
              suffix={rule.end.count === 1 ? "session" : "sessions"}
            >
              <input
                type="number"
                min="1"
                max="9999"
                required
                value={rule.end.count || ""}
                onChange={(e) =>
                  onChange({
                    ...rule,
                    end: { kind: "count", count: Number(e.target.value) },
                  })
                }
              />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
