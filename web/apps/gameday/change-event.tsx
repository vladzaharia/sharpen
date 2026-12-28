import { Unlink } from "lucide-react";
import { useId, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Form,
  Notice,
  TextField,
} from "../../../packages/ui/src";
import { EVENT_NO_MESSAGE } from "../../../src/copy";
import type { TeamEvent } from "../../../src/team/events";
import { fieldZone, plural } from "../../team/format";
import { EventName, EventRest } from "./entry-event";
import { EntrySheet, Pair } from "./entry-parts";
import { type EventFormProps, safeDate, useEventForm } from "./event-form";
import type { ListedEvent, Saved } from "./event-model";

/** An event of the calendar, changed on the same sheet it was added on. */
export function ChangeEvent(props: EventFormProps) {
  const { zone, today, onClose } = props;
  const id = useId();
  const form = useEventForm(props);
  const { fields, set, on, busy, disabled, submit, base } = form;
  return (
    <EntrySheet
      title="Edit event"
      unsaved={form.dirty}
      form={id}
      action="Save"
      refusal={form.refusal}
      error={form.error}
      busy={busy}
      disabled={disabled}
      onClose={onClose}
    >
      <Form
        id={id}
        className="rally-entry__form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {form.notice && <Notice tone="warning">{form.notice}</Notice>}
        {form.reason && (
          <Notice tone="warning">{form.reason}, check the event time</Notice>
        )}
        <EventName form={form} />
        <Pair>
          <TextField
            label="Date"
            error={on("date")}
            type="date"
            required
            value={fields.date}
            onChange={set("date")}
          />
          <TextField
            label="Time"
            suffix={fieldZone(zone, safeDate(fields.date))}
            error={on("start")}
            type="time"
            required
            value={fields.start}
            onChange={set("start")}
          />
        </Pair>
        <EventRest form={form} zone={zone} today={today} />
        {form.keepable && (
          <Button disabled={disabled} onClick={() => void submit(false, true)}>
            Keep event time
          </Button>
        )}
        {base?.gameId && (
          <Button
            variant="quiet"
            disabled={disabled}
            onClick={() => void submit(true)}
          >
            <Unlink size={16} aria-hidden /> Unlink from game
          </Button>
        )}
      </Form>
      {form.dialog}
    </EntrySheet>
  );
}

/** Whether to cancel, on snow: how many come, and who hears of it. */
/** "Blue Team vs Lake Lanterns" breaks only between the two teams. */
export const wholeSides = (name: string) =>
  name.length > 44
    ? name
    : name
        .split(" vs ")
        .map((side) =>
          side.length > 20 ? side : side.replaceAll(" ", "\u00a0"),
        )
        .join(" vs\u00a0");

export function CancelIt({
  what,
  name,
  said,
  told,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  what: "game" | "practice" | "event";
  name: string;
  said?: number;
  told: string;
  busy: boolean;
  error: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      title={`Cancel ${wholeSides(name)}?`}
      confirm={`Cancel ${what}`}
      cancel={`Keep ${what}`}
      tone="danger"
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>
        {said ? `${plural(said, "player")} said yes. ` : ""}
        {told}
      </p>
    </ConfirmDialog>
  );
}

export function CancelEntry({
  event,
  save,
  onClose,
}: {
  event: TeamEvent & Partial<Pick<ListedEvent, "counts">>;
  zone: string;
  save: () => Promise<Saved>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  return (
    <CancelIt
      what="event"
      name={event.title}
      said={event.counts?.in}
      told={`${EVENT_NO_MESSAGE} It cannot be restored.`}
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() => {
        setBusy(true);
        setError(null);
        void save().then((outcome) => {
          setBusy(false);
          if (outcome.kind === "refused") setError(new Error(outcome.message));
          else onClose();
        });
      }}
    />
  );
}
