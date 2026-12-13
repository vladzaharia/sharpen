import { Empty } from "./feedback.js";

export type ScheduleTask = {
  id: string;
  label: string;
  start: number;
  end: number;
};

export function ScheduleStrip({
  label,
  slots,
  tasks,
}: {
  label: string;
  slots: readonly string[];
  tasks: readonly ScheduleTask[];
}) {
  if (!tasks.length) return <Empty>No tasks.</Empty>;
  const order = tasks
    .map(({ id, label, start, end }) => {
      const valid =
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start > 0 &&
        end >= start &&
        end <= slots.length;
      return { id, label, start: valid ? start : Infinity, end };
    })
    .sort((a, b) => a.start - b.start);
  const gridTemplateColumns = `repeat(${Math.max(1, slots.length)},minmax(0,1fr))`;
  return (
    <div className="ui-schedule">
      <div aria-hidden="true" className="ui-schedule-head">
        <div className="ui-schedule-key" style={{ gridTemplateColumns }}>
          {slots.map((slot) => (
            <span key={slot}>{slot}</span>
          ))}
        </div>
      </div>
      <ol aria-label={label}>
        {order.map(({ id, label, start, end }) => {
          const valid = start !== Infinity;
          const range =
            start === end
              ? slots[start - 1]
              : `${slots[start - 1]} to ${slots[end - 1]}`;
          return (
            <li key={id}>
              <div>
                <strong>{label}</strong>
                <span>{valid ? range : "Unscheduled"}</span>
              </div>
              {valid && (
                <div
                  aria-hidden="true"
                  className="ui-schedule-track"
                  style={{ gridTemplateColumns }}
                >
                  <span
                    className="ui-schedule-bar"
                    style={{ gridColumn: `${start} / ${end + 1}` }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
