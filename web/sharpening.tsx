import type { Choice } from "./client";
import styles from "./session-work.css?url";
import { Field, Options } from "./ui";

export function WorkStyles() {
  return <link rel="stylesheet" href={styles} precedence="work" />;
}

export type WorkTarget = { kind: "adhoc" } | { kind: "event"; id: string };

export function WorkChoice({
  target,
  events,
  onChange,
}: {
  target?: WorkTarget;
  events: Choice[];
  onChange: (target: WorkTarget) => void;
}) {
  return (
    <>
      <fieldset className="work-choice">
        <legend>Sharpening for</legend>
        <label className="work-option">
          <input
            type="radio"
            name="purpose"
            value="event"
            required
            checked={target?.kind === "event"}
            disabled={!events.length}
            onChange={() =>
              onChange({
                kind: "event",
                id: events.length === 1 ? (events[0]?.id ?? "") : "",
              })
            }
          />
          Event
        </label>
        <label className="work-option">
          <input
            type="radio"
            name="purpose"
            value="adhoc"
            required
            checked={target?.kind === "adhoc"}
            onChange={() => onChange({ kind: "adhoc" })}
          />
          Walk-in
        </label>
      </fieldset>
      {target?.kind === "event" && (
        <Field label="Event">
          <Options
            name="event"
            required
            value={target.id}
            options={events}
            empty="Choose an event"
            onChange={(event) =>
              onChange({ kind: "event", id: event.target.value })
            }
          />
        </Field>
      )}
    </>
  );
}
