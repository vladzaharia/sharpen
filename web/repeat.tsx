import { Temporal } from "@js-temporal/polyfill";
import {
  addCalendarDays,
  type Frequency,
  nextDate,
  type RepeatRule,
} from "../src/recurrence";
import { Field } from "./ui";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function RepeatFields({
  rule,
  onChange,
  date,
}: {
  rule?: RepeatRule;
  onChange: (rule: RepeatRule | undefined) => void;
  date: string;
}) {
  const anchor = date ? Temporal.PlainDate.from(date) : undefined;
  const preview: string[] = [];
  if (
    rule &&
    anchor &&
    rule.interval > 0 &&
    (rule.frequency !== "weekly" || rule.weekdays?.length)
  ) {
    let cursor = date;
    for (
      let i = 0;
      i < 3 && (rule.end.kind !== "count" || i < rule.end.count);
      i++
    ) {
      const match = nextDate(date, cursor, rule);
      if (!match) break;
      preview.push(
        Temporal.PlainDate.from(match).toLocaleString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
        }),
      );
      cursor = addCalendarDays(match, 1);
    }
  }
  return (
    <div className="stack repeat-fields">
      <Field label="Repeat">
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
          <option value="">Does not repeat</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </select>
      </Field>
      {rule && (
        <>
          <div className="form-grid">
            <Field
              label={`Repeat every (${{ daily: "days", weekly: "weeks", monthly: "months", yearly: "years" }[rule.frequency]})`}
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
              <Field label="Repeat on">
                <select
                  value={rule.monthly}
                  onChange={(e) =>
                    onChange({
                      ...rule,
                      monthly:
                        e.target.value === "weekday" ? "weekday" : "date",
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
                <legend>Repeat on</legend>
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
            <Field label="Ends">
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
                <option value="date">On a date</option>
                <option value="count">After a number of sessions</option>
              </select>
            </Field>
            {rule.end.kind === "date" && (
              <Field label="End date">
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
              <Field label="Total sessions">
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
          </div>
          {preview.length > 0 && (
            <div className="repeat-preview">
              <strong>Next sessions</strong>
              <span>{preview.join(" · ")}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
