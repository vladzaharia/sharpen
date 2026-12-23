import { Unlink } from "lucide-react";
import { useId } from "react";
import {
  EVENT_ADD,
  EVENT_CANCEL,
  EVENT_DATE_LABEL,
  EVENT_EDIT,
  EVENT_END_LABEL,
  EVENT_PLACE_LABEL,
  EVENT_SAVE,
  EVENT_START_LABEL,
  EVENT_TITLE_LABEL,
  EVENT_WHO,
} from "../../../src/copy";
import type { TeamEvent } from "../../../src/team/events";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { zoneLabel } from "../../team/format";
import { Button, Failure, Field, Form, Notice, TextField } from "../../ui";
import {
  type EventFormProps,
  fixtureLabel,
  safeDate,
  useEventForm,
} from "./event-form";
import sheets from "./event-sheets.css?url";

export { fixtureLabel };

/** An event of the game on screen. The calendar has its own sheets. */
export function EventSheet(
  props: EventFormProps & { onCancel: (event: TeamEvent) => void },
) {
  const { zone, game, event, onClose, onCancel } = props;
  const form = useId();
  const {
    base,
    fields,
    set,
    on,
    refusal,
    picker,
    selected,
    choose,
    notice,
    reason,
    keepable,
    busy,
    disabled,
    submit,
    dialog,
  } = useEventForm(props);

  return (
    <Task
      title={event ? EVENT_EDIT : EVENT_ADD}
      paint="snow"
      className="rally-event-sheets"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button
            type="submit"
            form={form}
            variant="primary"
            disabled={disabled}
          >
            {event ? EVENT_SAVE : EVENT_ADD}
          </Button>
          {base ? (
            <Button
              variant="danger"
              disabled={disabled}
              onClick={() => onCancel(base)}
            >
              {EVENT_CANCEL}
            </Button>
          ) : (
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          )}
        </>
      }
    >
      <Styles href={sheets} />
      <Form
        id={form}
        className="stack gd-event-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {notice && <Notice tone="warning">{notice}</Notice>}
        {reason && (
          <Notice tone="warning">{reason} · Check the event time</Notice>
        )}
        <TextField
          label={
            game?.team ? `Title · ${game.team.name} members` : EVENT_TITLE_LABEL
          }
          error={on("title")}
          required
          maxLength={80}
          autoComplete="off"
          value={fields.title}
          onChange={set("title")}
        />
        {!game?.team && <p className="gd-contact-who">{EVENT_WHO}</p>}
        <TextField
          label={EVENT_PLACE_LABEL}
          error={on("place")}
          maxLength={80}
          autoComplete="off"
          value={fields.place}
          onChange={set("place")}
        />
        <div className="gd-event-times">
          <TextField
            label={EVENT_DATE_LABEL}
            error={on("date")}
            type="date"
            required
            value={fields.date}
            onChange={set("date")}
          />
          <TextField
            label={`${EVENT_START_LABEL} · ${zoneLabel(zone, safeDate(fields.date))}`}
            error={on("start")}
            type="time"
            required
            value={fields.start}
            onChange={set("start")}
          />
          <TextField
            label="End date"
            error={on("endDate")}
            type="date"
            required
            value={fields.endDate ?? fields.date}
            onChange={set("endDate")}
          />
          <TextField
            label={`${EVENT_END_LABEL} · ${zoneLabel(zone, safeDate(fields.endDate))}`}
            error={on("end")}
            type="time"
            required
            value={fields.end}
            onChange={set("end")}
          />
        </div>
        <Field label="Game" error={on("gameId")}>
          <select
            value={selected?.id ?? ""}
            onChange={(event) => {
              const id = event.target.value;
              if (id === "find")
                picker.setOtherDay(safeDate(fields.date) ?? props.today);
              else choose(id);
            }}
          >
            <option value="">No game</option>
            {picker.games.map((game) => (
              <option key={game.id} value={game.id}>
                {fixtureLabel(game)}
              </option>
            ))}
            {picker.otherDay === undefined && (
              <option value="find">Find another date…</option>
            )}
          </select>
        </Field>
        {picker.otherDay !== undefined && (
          <TextField
            label="Game date"
            type="date"
            value={picker.otherDay}
            onChange={(e) => picker.setOtherDay(e.target.value)}
          />
        )}
        {picker.failed && (
          <Failure
            error={new Error("Couldn’t load games.")}
            retry={picker.retry}
          />
        )}
        {keepable && (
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
        {refusal && <Notice tone="error">{refusal}</Notice>}
      </Form>
      {dialog}
    </Task>
  );
}
