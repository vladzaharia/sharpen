import {
  Agenda,
  type AgendaEntry,
  Button,
  DatePicker,
  type DateRange,
  Form,
  localSeconds,
} from "@sharpen/ui";
import { useState } from "react";

const names = { start: "outbound", end: "inbound" };

export default function RoadTrip() {
  const [dates, setDates] = useState<DateRange>({
    start: "2027-03-12",
    end: "2027-03-15",
  });
  const [trips, setTrips] = useState<AgendaEntry[]>([]);

  return (
    <Form
      className="stack"
      aria-label="Travel dates"
      onSubmit={(event) => {
        event.preventDefault();
        const start = localSeconds(dates.start, "09:00");
        const end = localSeconds(dates.end, "23:30");
        if (start !== null && end !== null)
          setTrips([
            { id: "leave", content: "Outbound bus", start },
            {
              id: "return",
              content: "Return bus",
              start: end,
              end: end + 3600,
            },
          ]);
      }}
    >
      <DatePicker
        label="Road trip"
        mode="range"
        names={names}
        value={dates}
        min="2027-03-01"
        max="2027-05-31"
        unavailableDates={["2027-03-18"]}
        required
        onValueChange={(next) => {
          setDates(next);
          setTrips([]);
        }}
      />
      <div className="actions">
        <Button type="submit" variant="primary">
          Plan travel
        </Button>
      </div>
      {trips.length > 0 && <Agenda label="Bus times" items={trips} />}
    </Form>
  );
}
