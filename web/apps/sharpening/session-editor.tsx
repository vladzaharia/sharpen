import { type ChangeEvent, useState } from "react";
import { DateField } from "../../../packages/ui/src";
import { gameDateTime } from "../../../src/core/game-clock";
import { parseLocalTime } from "../../../src/local-time";
import {
  matchesSessionEdit,
  sessionEditBase,
} from "../../../src/session-state";
import type { Dashboard } from "../../client";
import { Task } from "../../shell/side";
import { zoneLabel } from "../../team/format";
import { Button, Field, Form, Notice, Options, when } from "../../ui";
import type { Session } from "./session-status";

function fields(session: Session, zone: string) {
  const start = gameDateTime(session.startsAt, zone);
  return {
    description: session.description,
    date: start.toPlainDate().toString(),
    time: start.toPlainTime().toString({ smallestUnit: "minute" }),
    slots: String(session.capacity),
    channelId: session.channelId,
  };
}

export function EditSession({
  data,
  session,
  latest,
  zone,
  onClose,
  save,
  busy,
  error,
}: {
  data: Dashboard;
  session: Session;
  latest: Session;
  zone: string;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const [base, setBase] = useState(() => sessionEditBase(session, zone));
  const [before, setBefore] = useState(() => fields(session, zone));
  const [draft, setDraft] = useState(before);
  const [invalid, setInvalid] = useState("");
  const [edited, setEdited] = useState(false);
  const changed = !matchesSessionEdit(base, latest, zone);
  const occupied = Math.max(
    0,
    ...latest.reservations.map((booking) => booking.slot + 1),
  );
  const hidden = !data.channels.some(
    (choice) => choice.id === latest.channelId,
  );
  const locked = busy || changed;
  const channelChanged =
    draft.channelId !== latest.channelId && !latest.messageId;
  const touched = Object.entries(before).some(
    ([name, value]) => draft[name as keyof typeof draft] !== value,
  );
  const issue = invalid || (!edited && !changed && error?.message);

  function update(name: keyof typeof draft, value: string) {
    setDraft((old) => ({ ...old, [name]: value }));
    setInvalid("");
    setEdited(true);
  }
  function control(name: keyof typeof draft) {
    return {
      name,
      value: draft[name],
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        update(name, event.currentTarget.value),
    };
  }
  function review() {
    // Keep the operator's explicit edits. Rebase untouched values, including
    // the selected channel when publication locked it in the meantime.
    const next = fields(latest, zone);
    const merged = { ...next };
    for (const name of Object.keys(before) as (keyof typeof draft)[]) {
      if (
        draft[name] !== before[name] &&
        !(name === "channelId" && latest.messageId)
      )
        merged[name] = draft[name];
    }
    setDraft(merged);
    setBefore(next);
    setBase(sessionEditBase(latest, zone));
    setEdited(true);
    setInvalid("");
  }
  return (
    <Task
      title="Edit session"
      onClose={onClose}
      busy={busy}
      footer={
        <Button
          variant="primary"
          type="submit"
          form="edit-session-form"
          disabled={locked || !touched}
        >
          Save
        </Button>
      }
    >
      <Form
        id="edit-session-form"
        className="sched-grid"
        onSubmit={(event) => {
          event.preventDefault();
          if (locked || !touched) return;
          try {
            parseLocalTime(`${draft.date} ${draft.time}`, zone);
          } catch (failure) {
            setInvalid(
              failure instanceof Error
                ? failure.message
                : "Choose another time.",
            );
            return;
          }
          if (
            channelChanged &&
            !data.channels.some((choice) => choice.id === draft.channelId)
          ) {
            setInvalid("Choose a Discord channel.");
            return;
          }
          setEdited(false);
          setInvalid("");
          void save({
            action: "session-edit",
            sessionId: latest.id,
            expectedSession: base,
            description: draft.description,
            date: draft.date,
            time: draft.time,
            slots: Number(draft.slots),
            ...(channelChanged && { channelId: draft.channelId }),
          });
        }}
      >
        {changed && (
          <div className="stack wide">
            <Notice tone="warning">
              This session changed. {latest.description} ·{" "}
              {when(latest.startsAt, zone)} · {latest.capacity}{" "}
              {latest.capacity === 1 ? "slot" : "slots"}
            </Notice>
            <Button onClick={review} disabled={busy}>
              Keep my edits
            </Button>
          </div>
        )}
        <Field label="Name players see" className="wide">
          <input
            {...control("description")}
            maxLength={200}
            disabled={busy}
            required
          />
        </Field>
        <DateField
          label="Date"
          name="date"
          value={draft.date}
          onValueChange={(date) => update("date", date)}
          disabled={busy}
          required
        />
        <DateField
          label={`Time (${zoneLabel(zone, draft.date || undefined)})`}
          name="time"
          value={draft.time}
          onValueChange={(time) => update("time", time)}
          type="time"
          date={draft.date}
          timeZone={zone}
          disabled={busy}
          required
        />
        <Field label="Slots">
          <input
            {...control("slots")}
            type="number"
            min={Math.max(1, occupied)}
            max={data.settings.maxSlots}
            data-invalid={
              draft.slots && Number(draft.slots) < occupied
                ? `Slot ${occupied} is booked.`
                : undefined
            }
            disabled={busy}
            required
          />
        </Field>
        <Field label="Channel">
          <Options
            {...control("channelId")}
            options={
              hidden
                ? [
                    { id: latest.channelId, name: "Current channel" },
                    ...data.channels,
                  ]
                : data.channels
            }
            value={latest.messageId ? latest.channelId : draft.channelId}
            disabled={busy || !!latest.messageId}
            required
          />
        </Field>
        {issue && (
          <div className="wide">
            <Notice tone="error">{issue}</Notice>
          </div>
        )}
      </Form>
    </Task>
  );
}
