import { Disclosure, Timeline as Steps } from "../../../packages/ui/src";
import { dutyHeading, jerseyName, lockerRoomName } from "../../../src/copy";
import { localDate } from "../../../src/local-time";
import type { Plan } from "../../../src/mobile/model";
import { minutes, type Trip } from "../../../src/mobile/planner";
import { RinkPlace } from "../../rinks/place";
import { Badge, SelectField } from "../../ui";
import { planGuide } from "./plans";

export function dateLabel(plan: Plan, at = plan.start) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: plan.zone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(at);
}

export function clock(plan: Pick<Plan, "start" | "zone">, time: number) {
  const other =
    localDate(time / 1000, plan.zone) !==
    localDate(plan.start / 1000, plan.zone);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: plan.zone,
    hour: "numeric",
    minute: "2-digit",
    ...(other && { weekday: "short" }),
  }).format(time);
}

export function planLabel(plan: Plan) {
  return [dateLabel(plan), clock(plan, plan.start), plan.title].join(" · ");
}

export function nextTime(plan: Plan, now: number) {
  if ((plan.final || plan.end <= now) && plan.back && plan.back > now) {
    if (plan.headHome && plan.headHome > now)
      return `Head home at ${clock(plan, plan.headHome)}`;
    return `Home around ${clock(plan, plan.back)}`;
  }
  const leave =
    plan.leave !== undefined && plan.leave > now ? plan.leave : undefined;
  const start = leave ?? plan.start;
  const when = clock({ start, zone: plan.zone }, start);
  const action =
    start <= now ? "In progress" : leave ? `Leave at ${when}` : when;
  return `${dateLabel(plan, start)} · ${action}`;
}

export const wakeAt = (plan: Plan, trip: Trip) =>
  plan.pack !== undefined ? plan.pack - trip.breakfast * minutes : undefined;

/** An alarm at this time rings after it is time to pack. */
export const afterPacking = (plan: Plan, time: number) =>
  time > (plan.pack ?? plan.start);

export function PlanPicker({
  options,
  plan,
  select,
  disabled,
  label = "Upcoming plans",
}: {
  options: Plan[];
  plan?: Plan;
  select: (id: string) => void;
  disabled?: boolean;
  label?: string;
}) {
  const value = plan && (
    <span className="trip-event">
      <strong>{plan.title}</strong>
      <span>
        {dateLabel(plan)} · {clock(plan, plan.start)} {zoneName(plan)}
      </span>
    </span>
  );
  return (
    <div className="trip-place">
      {value && options.length === 1 ? (
        value
      ) : (
        <SelectField
          label={label}
          hideLabel
          disabled={disabled}
          value={plan?.id ?? ""}
          options={options.map((p) => ({
            value: p.id,
            label: planLabel(p),
            content: (
              <span className="trip-event">
                <strong>{p.title}</strong>
                <span>
                  {dateLabel(p)} · {clock(p, p.start)}
                  {p.kind !== "busy" && p.place && ` · ${p.place}`}
                </span>
              </span>
            ),
          }))}
          renderValue={() => value ?? <span>Choose a plan</span>}
          onValueChange={select}
        />
      )}
      {plan?.place && plan.kind !== "busy" && (
        <strong>
          {planGuide(plan) ? (
            <RinkPlace rink={plan.place}>{plan.place}</RinkPlace>
          ) : (
            plan.place
          )}
        </strong>
      )}
    </div>
  );
}

function zoneName(plan: Plan) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: plan.zone,
    timeZoneName: "short",
  })
    .formatToParts(plan.start)
    .find((s) => s.type === "timeZoneName")?.value;
}

export function TripSummary({
  plan,
  drive,
  remaining,
}: {
  plan: Plan;
  drive?: number;
  remaining?: { label: string; time: number }[];
}) {
  const time = (label: string, ms: number) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd>
        <time dateTime={new Date(ms).toISOString()}>{clock(plan, ms)}</time>
      </dd>
    </div>
  );
  return (
    <dl className="trip-summary" aria-label={`Times in ${plan.zone}`}>
      {plan.captain ? (
        <>
          {plan.dress !== undefined &&
            plan.dress < plan.start &&
            time("Dressed by", plan.dress)}
          {time(plan.kind === "game" ? "Puck drop" : "Start", plan.start)}
          {!plan.final && time("Finish", plan.end)}
        </>
      ) : remaining?.length ? (
        remaining.map((step) => time(step.label, step.time))
      ) : (
        <>
          {time(
            plan.arrive === undefined ? "Start" : "Leave",
            plan.leave ?? plan.start,
          )}
          {drive !== undefined && (
            <div>
              <dt>Drive</dt>
              <dd>{drive} min</dd>
            </div>
          )}
          {plan.arrive !== undefined && time("Arrive", plan.arrive)}
          {drive === undefined &&
            time(
              plan.back === undefined ? "Finish" : "Home",
              plan.back ?? plan.end,
            )}
        </>
      )}
    </dl>
  );
}

export function Timeline({
  plan,
  now,
  gameDay,
  dropOff,
  alarm,
  reminder,
}: {
  plan: Plan;
  now: number;
  gameDay: boolean;
  dropOff?: number;
  alarm?: number;
  reminder?: boolean;
}) {
  const start =
    plan.kind === "game"
      ? "Puck drop"
      : plan.kind === "practice"
        ? "Practice"
        : "Start";
  const times: [string, number | undefined][] = [
    [reminder ? "Wake reminder" : "Wake up", alarm],
    ["Pack", plan.pack],
    ["Leave", plan.leave],
    ["Arrive", plan.arrive],
    ["Drop off skates", dropOff],
    ["Dressed by", plan.kind === "ice" ? undefined : plan.dress],
    [start, plan.start],
    ["Finish", plan.final ? undefined : plan.end],
    [
      "Head home",
      plan.headHome &&
      plan.headHome > plan.end &&
      plan.back &&
      plan.headHome < plan.back
        ? plan.headHome
        : undefined,
    ],
    ["Home", plan.back],
  ];

  const steps = times
    .flatMap(([name, time]) =>
      time === undefined
        ? []
        : [
            {
              id: name,
              label: name,
              time,
              when: (
                <time dateTime={new Date(time).toISOString()}>
                  {clock(plan, time)}
                  {name === start && ` ${zoneName(plan)}`}
                </time>
              ),
            },
          ],
    )
    .sort((a, b) => a.time - b.time);
  const underway =
    gameDay &&
    plan.confirmed &&
    (plan.kind === "game" || plan.kind === "practice") &&
    now >= (plan.leave ?? plan.start);
  // When an allowance is zero, the later step at the same time takes over.
  const remaining = underway
    ? steps
        .filter(
          (step, i) => step.time > now && step.time !== steps[i + 1]?.time,
        )
        .slice(0, 3)
    : undefined;
  const next = remaining?.[0] ?? steps.find((step) => step.time > now);
  return (
    <>
      {plan.end > now && (plan.room || plan.jersey) && (
        <span className="trip-explanation">
          {[
            plan.room && lockerRoomName(plan.room),
            plan.jersey && jerseyName(plan.jersey),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
      {plan.end > now && !!plan.duties?.length && (
        <span className="trip-explanation">
          {dutyHeading(plan.duties.length)} · {plan.duties.join(", ")}
        </span>
      )}
      <TripSummary plan={plan} remaining={remaining} />
      {alarm !== undefined && afterPacking(plan, alarm) && (
        <Badge tone="warning">Alarm after packing time</Badge>
      )}
      {plan.arrive !== undefined && (
        <Disclosure
          className="trip-steps"
          summary={
            <>
              <strong>Full schedule</strong>
              {next && !underway && (
                <span>
                  {next.label} · {clock(plan, next.time)}
                </span>
              )}
            </>
          }
        >
          <Steps
            label={`Trip times in ${plan.zone}`}
            items={steps.map((step) => ({ ...step, current: step === next }))}
          />
        </Disclosure>
      )}
    </>
  );
}
