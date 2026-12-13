import {
  Button,
  DateField,
  DatePicker,
  DateTimeField,
  Form,
  type LocalDateTime,
  localSeconds,
} from "@sharpen/ui";
import { useState } from "react";

const replyNames = { date: "replyDay", time: "replyTime" };
const pair = {
  gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,10rem),1fr))",
};

export default function IceBooking() {
  const [date, setDate] = useState("2027-03-12");
  const [start, setStart] = useState("18:00");
  const [end, setEnd] = useState("19:30");
  const [reply, setReply] = useState<LocalDateTime>({ date: "", time: "" });
  const [minutes, setMinutes] = useState<number>();

  return (
    <Form
      className="stack"
      aria-label="Pacific ice time"
      onChange={() => setMinutes(undefined)}
      onSubmit={(event) => {
        event.preventDefault();
        const from = localSeconds(date, start);
        const to = localSeconds(date, end);
        if (from !== null && to !== null) setMinutes((to - from) / 60);
      }}
    >
      <DatePicker
        label="Ice date"
        name="date"
        required
        value={date}
        unavailableDates={["2027-03-13"]}
        onValueChange={(value) => {
          setDate(value);
          setMinutes(undefined);
        }}
      />
      <div className="form-grid" style={pair}>
        <DateField
          type="time"
          label="Starts"
          name="start"
          date={date}
          value={start}
          onValueChange={setStart}
          required
        />
        <DateField
          type="time"
          label="Ends"
          name="end"
          date={date}
          value={end}
          onValueChange={setEnd}
          error={end && end <= start ? "Choose a later end." : undefined}
          required
        />
      </div>
      <DateTimeField
        label="Reply by"
        names={replyNames}
        value={reply}
        onValueChange={setReply}
        error={
          date &&
          start &&
          reply.date &&
          reply.time &&
          `${reply.date}T${reply.time}` >= `${date}T${start}`
            ? "Choose a time before practice."
            : undefined
        }
      />
      <div className="actions">
        <Button variant="primary" type="submit">
          Check ice time
        </Button>
        {minutes !== undefined && (
          <output>
            {minutes} {minutes === 1 ? "minute" : "minutes"}
          </output>
        )}
      </div>
    </Form>
  );
}
