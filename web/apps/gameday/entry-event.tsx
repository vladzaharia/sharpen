import { useState } from "react";
import {
  Button,
  Failure,
  SelectField,
  TextField,
} from "../../../packages/ui/src";
import { EVENT_PLACE_LABEL, EVENT_WHO } from "../../../src/copy";
import { fieldZone } from "../../team/format";
import { Pair } from "./entry-parts";
import { fixtureLabel, safeDate, type useEventForm } from "./event-form";
import { RinkField } from "./rink-field";

type EventForm = ReturnType<typeof useEventForm>;

/** The hour an event ends, its day once that is another one, and where it is. */
function Ends({ form, zone }: { form: EventForm; zone: string }) {
  const { fields, set, on, guild } = form;
  const [other, setOther] = useState(false);
  const endDate = fields.endDate ?? fields.date;
  return (
    <>
      <Pair>
        <TextField
          label="Ends"
          suffix={fieldZone(zone, safeDate(endDate))}
          error={on("end")}
          type="time"
          required
          value={fields.end}
          onChange={set("end")}
        />
        {other || endDate !== fields.date || on("endDate") ? (
          <TextField
            label="End date"
            error={on("endDate")}
            type="date"
            required
            value={endDate}
            onChange={set("endDate")}
          />
        ) : (
          <Button
            variant="quiet"
            className="rally-entry__more"
            onClick={() => setOther(true)}
          >
            Ends another day
          </Button>
        )}
      </Pair>
      <RinkField
        label={EVENT_PLACE_LABEL}
        guild={guild}
        max={80}
        error={on("place")}
        value={fields.place}
        onValue={(value) => set("place")({ target: { value } })}
      />
    </>
  );
}

/** What an event has besides its day and start: name, end, place and game. */
export function EventName({ form }: { form: EventForm }) {
  return (
    <TextField
      label="Name"
      error={form.on("title")}
      required
      maxLength={80}
      autoComplete="off"
      value={form.fields.title}
      onChange={form.set("title")}
    />
  );
}

export function EventRest({
  form,
  zone,
  today,
}: {
  form: EventForm;
  zone: string;
  today: string;
}) {
  const { picker, selected, choose, on, fields } = form;
  const gone = on("gameId");
  return (
    <>
      <Ends form={form} zone={zone} />
      <SelectField
        label="Goes with"
        value={selected?.id ?? ""}
        onValueChange={(id) => {
          if (id === "find") picker.setOtherDay(safeDate(fields.date) ?? today);
          else choose(id);
        }}
        empty="No game"
        options={[
          ...picker.games.map((game) => ({
            value: game.id,
            label: fixtureLabel(game),
          })),
          ...(picker.otherDay === undefined
            ? [{ value: "find", label: "Find another date…" }]
            : []),
        ]}
      />
      {gone && (
        <p className="field-error" role="alert">
          {gone}
        </p>
      )}
      {picker.otherDay !== undefined && (
        <TextField
          label="Game date"
          type="date"
          value={picker.otherDay}
          onChange={(event) => picker.setOtherDay(event.target.value)}
        />
      )}
      {picker.failed && (
        <Failure error="Couldn’t load games" retry={picker.retry} />
      )}
      <p className="rally-entry__who">{EVENT_WHO}</p>
    </>
  );
}
