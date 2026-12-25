import { Car } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  Checkbox,
  DateField,
  Field,
  Form,
  Group,
  ListRow,
  Reveal,
  RowList,
} from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import {
  customPeriod,
  type Interval,
  localMinute,
  nextDate,
} from "../device/ice-window";
import { SteppedTask } from "../step";
import {
  anyHours,
  FIRST,
  fieldHour,
  hourField,
  hourWord,
  type IceDays,
  type IceHours,
} from "./ice-board";

const DAYS: { value: IceDays; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "weeknights", label: "Weeknights" },
  { value: "weekend", label: "Weekend" },
];

/** On which days and in which hours a person can skate, or one trip that ends on a later day. */
export function IceHoursTask({
  hours,
  trip,
  at,
  to,
  zone,
  onHours,
  onTrip,
  travel,
  close,
  children,
}: {
  hours: IceHours;
  trip?: Interval;
  at: number;
  to: number;
  zone: string;
  onHours(hours: IceHours): void;
  onTrip(trip: Interval): void;
  travel(): void;
  close(): void;
  /** A step over the hours: the phone's travel times. */
  children?: ReactNode;
}) {
  const [now] = localMinute(at, zone).split("T") as [string];
  const [last] = localMinute(to, zone).split("T") as [string];
  const part = (ms: number) =>
    localMinute(ms, zone).split("T") as [string, string];
  const [later, setLater] = useState(!!trip);
  const [days, setDays] = useState(hours.days);
  const [leave, setLeave] = useState(
    trip ? part(trip.start)[1] : hourField(hours.from),
  );
  const [home, setHome] = useState(
    trip ? part(trip.end)[1] : hourField(hours.to),
  );
  const [day, setDay] = useState(trip ? part(trip.start)[0] : now);
  const [back, setBack] = useState(trip ? part(trip.end)[0] : nextDate(now));
  const [problem, setProblem] = useState<string>();
  function submit() {
    try {
      if (later) {
        onTrip(
          customPeriod(`${day} ${leave}`, `${back} ${home}`, at, to, zone),
        );
      } else {
        const from = fieldHour(leave, "from");
        if (from < FIRST)
          throw new Error(`Leave at ${hourWord(FIRST)} or later.`);
        const until = fieldHour(home, "to");
        if (until <= from) throw new Error("Choose a later return time.");
        onHours({ ...anyHours, from, to: until, days });
      }
      close();
    } catch (error) {
      setProblem((error as Error).message);
    }
  }
  return (
    <SteppedTask
      title="When you can skate"
      paint="snow"
      onClose={close}
      footer={
        <Button
          type="submit"
          form="ice-hours"
          variant="primary"
          size="big"
          wide
        >
          Show ice
        </Button>
      }
    >
      <Form
        id="ice-hours"
        className="calendar-find-ice__form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onChange={() => setProblem(undefined)}
      >
        <Reveal when={!later}>
          <span className="calendar-find-ice__label" aria-hidden="true">
            Day
          </span>
          <Slab label="Day" options={DAYS} value={days} onChange={setDays} />
        </Reveal>
        <Reveal when={later}>
          <DateField
            label="Day"
            value={day}
            min={now}
            max={last}
            required={later}
            disabled={!later}
            onValueChange={setDay}
          />
        </Reveal>
        <Field label="Leave after">
          <input
            type="time"
            required
            value={leave}
            onChange={(event) => setLeave(event.currentTarget.value)}
          />
        </Field>
        <Reveal when={later}>
          <DateField
            label="Return date"
            value={back}
            min={day || now}
            max={last}
            required={later}
            disabled={!later}
            onValueChange={setBack}
          />
        </Reveal>
        <Field label="Home by" error={problem}>
          <input
            type="time"
            required
            value={home}
            onChange={(event) => setHome(event.currentTarget.value)}
          />
        </Field>
        <Checkbox
          label="Return another day"
          checked={later}
          onCheckedChange={(on) => {
            setLater(on);
            setProblem(undefined);
          }}
        />
      </Form>
      <Group>
        <RowList label="Trip" cells={{ lead: true, last: true }}>
          <ListRow
            name="Travel times"
            lead={<Car size={21} aria-hidden />}
            open={
              <button type="button" aria-haspopup="dialog" onClick={travel} />
            }
          />
        </RowList>
      </Group>
      {children}
    </SteppedTask>
  );
}
