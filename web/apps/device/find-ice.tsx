import { Clock3 } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "../../../packages/ui/src";
import { localDate } from "../../../src/local-time";
import { Button, Checkbox, Field, Form, Notice } from "../../ui";
import { Results, type Source } from "./ice-results";
import type { IceSearch } from "./ice-trips";
import {
  customPeriod,
  defaultHours,
  type IcePeriod,
  type Interval,
  initialPeriod,
  localMinute,
  nextDate,
  periodBounds,
} from "./ice-window";

type Search = Source & {
  filter: IceSearch;
  refine: (search: IceSearch) => void;
  period?: IcePeriod;
  choose: (selection: IcePeriod) => void;
  travel: () => void;
};

const periods = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "week", label: "7 days" },
] as const;

function Hours({
  agenda: { zone },
  snapshot: { at, to },
  phone,
  from,
  period,
  choose,
  cancel,
}: Search & { from: number; cancel: () => void }) {
  const region = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    region.current?.focus({ preventScroll: true });
  }, []);
  const [problem, setProblem] = useState("");
  const [initial] = useState(() => {
    const { start, end } =
      typeof period === "object" ? period : defaultHours(from, to, zone);
    return { leave: localMinute(start, zone), home: localMinute(end, zone) };
  });
  const [day, setDay] = useState(initial.leave.slice(0, 10));
  const [later, setLater] = useState(initial.home.slice(0, 10) !== day);
  const firstReturn = nextDate(day);
  const last = localDate(to / 1000, zone);
  const time = (name: string, label: string, value: string) => (
    <Field label={label}>
      <input type="time" name={name} defaultValue={value.slice(11)} required />
    </Field>
  );
  return (
    <search tabIndex={-1} aria-label="Set hours" ref={region}>
      <Form
        className="trip-stack"
        aria-label="Custom hours"
        onChange={() => setProblem("")}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const start = `${data.get("day")} ${data.get("start")}`;
          const end = `${data.get("return") ?? data.get("day")} ${data.get("end")}`;
          try {
            choose(customPeriod(start, end, at, to, zone));
          } catch (error) {
            setProblem(
              error instanceof Error
                ? error.message
                : "Choose a different time.",
            );
          }
        }}
      >
        <Field label="Day">
          <input
            type="date"
            name="day"
            min={localDate(at / 1000, zone)}
            max={last}
            defaultValue={day}
            required
            onChange={({ currentTarget: input }) => {
              if (input.validity.valid) setDay(input.value);
            }}
          />
        </Field>
        <div className="trip-window">
          {time("start", "Leave after", initial.leave)}
          {time("end", "Home by", initial.home)}
        </div>
        {day < last && (
          <>
            <Checkbox
              label="Return another day"
              checked={later}
              onCheckedChange={setLater}
            />
            {later && (
              <Field label="Return date">
                <input
                  type="date"
                  name="return"
                  min={firstReturn}
                  max={last}
                  key={day}
                  defaultValue={
                    initial.home.slice(0, 10) > day
                      ? initial.home.slice(0, 10)
                      : firstReturn
                  }
                  required
                />
              </Field>
            )}
          </>
        )}
        <small className="trip-explanation">
          {zoneLabel(zone, at)} · Up to 7 days
        </small>
        {problem && <Notice tone="error">{problem}</Notice>}
        <div className="trip-actions">
          <Button onClick={cancel}>Cancel</Button>
          <Button type="submit" variant="primary">
            {phone.native && phone.settings.check
              ? "Check calendar and ice"
              : "Check ice times"}
          </Button>
        </div>
      </Form>
    </search>
  );
}

function zoneLabel(zone: string, date: number) {
  return (
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "longGeneric",
    })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? zone
  );
}

function SearchDates({
  bounds: { start, end },
  zone,
  custom,
}: {
  bounds: Interval;
  zone: string;
  custom: boolean;
}) {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
  });
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  });
  const clock = (stamp: number) =>
    time.format(stamp).replace(/ (?=[AP]M)/, "\u00a0");
  const singleDay =
    localDate(start / 1000, zone) === localDate(end / 1000, zone);
  return (
    <div className="trip-dates">
      {!custom ||
      (localMinute(start, zone).endsWith("T00:00") &&
        localMinute(end, zone).endsWith("T00:00")) ? (
        <strong>{date.formatRange(start, end - 1)}</strong>
      ) : singleDay ? (
        <>
          <strong>{date.format(start)}</strong>
          <span>
            {clock(start)} – {clock(end)}
          </span>
        </>
      ) : (
        <>
          <strong>
            {date.format(start)} · {clock(start)}
          </strong>
          <strong>
            to {date.format(end)} · {clock(end)}
          </strong>
        </>
      )}
      <span>{zoneLabel(zone, start)}</span>
    </div>
  );
}

export function FindIce(props: Search) {
  const {
    agenda: { zone },
    snapshot: { at, to },
    phone,
    filter: { day },
    travel,
  } = props;
  const period = useMemo(
    () => props.period ?? initialPeriod(at, to, zone, day),
    [props.period, at, to, zone, day],
  );
  const bounds = useMemo(
    () => periodBounds(period, at, to, zone),
    [period, at, to, zone],
  );
  const [editing, edit] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (!editing && restore.current) {
      restore.current = false;
      editButton.current?.focus({ preventScroll: true });
    }
  }, [editing]);
  const custom = typeof props.period === "object";
  const { drive, returning } = phone.settings.trip;
  const choose = (value: IcePeriod) => {
    props.choose(value);
    edit(false);
  };
  return (
    <div className="trip-stack">
      <Segmented
        hideLabel
        label="When"
        className="trip-periods"
        value={typeof period === "string" && !editing ? period : ""}
        options={periods}
        onValueChange={(value) => {
          const match = periods.find((p) => p.value === value);
          if (match) choose(match.value);
        }}
      />
      {editing ? (
        <Hours
          {...props}
          from={bounds.start}
          choose={(value) => {
            restore.current = true;
            choose(value);
          }}
          cancel={() => {
            restore.current = true;
            edit(false);
          }}
        />
      ) : (
        <>
          <div className="trip-row">
            <SearchDates bounds={bounds} zone={zone} custom={custom} />
            <Button ref={editButton} onClick={() => edit(true)}>
              <Clock3 size={16} aria-hidden />
              {custom ? "Edit hours" : "Set hours"}
            </Button>
          </div>
          <div className="trip-row trip-allowance">
            <span>
              Includes parking, changing and{" "}
              {drive === returning
                ? `a ${drive} min drive each way`
                : `${drive} min there and ${returning} min back`}
              .
            </span>
            <Button variant="quiet" onClick={travel}>
              Travel times
            </Button>
          </div>
          <Results
            {...props}
            window={bounds}
            widen={period === "week" ? undefined : () => choose("week")}
          />
        </>
      )}
    </div>
  );
}
