import { CalendarX2, CircleAlert, Unlink } from "lucide-react";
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
import {
  Button,
  Failure,
  Field,
  Form,
  InFlight,
  Notice,
  TextField,
} from "../../ui";
import { timeLabel } from "./entry-parts";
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
  const { zone, event, onClose, onCancel } = props;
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

  const word = event ? EVENT_SAVE : EVENT_ADD;
  const trouble = refusal ?? notice;

  return (
    <Task
      title={event ? EVENT_EDIT : EVENT_ADD}
      paint="snow"
      className={`rally-event-sheets${trouble ? " rally-event-sheets--refused" : ""}`}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          {trouble && (
            <p className="rally-event-sheets__refused" role="alert">
              <CircleAlert size={20} strokeWidth={2.6} aria-hidden />
              <span>{trouble}</span>
            </p>
          )}
          <Button
            type="submit"
            form={form}
            variant="primary"
            size="big"
            wide
            disabled={disabled}
            aria-busy={busy || undefined}
          >
            {busy ? <InFlight>{word}</InFlight> : word}
          </Button>
          {base?.gameId && (
            <Button disabled={disabled} onClick={() => void submit(true)}>
              <Unlink size={18} aria-hidden /> Unlink from game
            </Button>
          )}
          {base && (
            <Button
              variant="danger"
              disabled={disabled}
              onClick={() => onCancel(base)}
            >
              <CalendarX2 size={18} aria-hidden /> {EVENT_CANCEL}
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
        {reason && (
          <Notice tone="warning">{reason} · Check the event time</Notice>
        )}
        <TextField
          label={EVENT_TITLE_LABEL}
          hint={EVENT_WHO}
          error={on("title")}
          maxLength={80}
          autoComplete="off"
          value={fields.title}
          onChange={set("title")}
        />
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
            value={fields.date}
            onChange={set("date")}
          />
          <TextField
            label={timeLabel(EVENT_START_LABEL, zone, safeDate(fields.date))}
            error={on("start")}
            type="time"
            value={fields.start}
            onChange={set("start")}
          />
          <TextField
            label="End date"
            error={on("endDate")}
            type="date"
            value={fields.endDate ?? fields.date}
            onChange={set("endDate")}
          />
          <TextField
            label={timeLabel(EVENT_END_LABEL, zone, safeDate(fields.endDate))}
            error={on("end")}
            type="time"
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
      </Form>
      {dialog}
    </Task>
  );
}
