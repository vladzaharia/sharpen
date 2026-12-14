import { Fragment } from "react";
import { lockerRoomName } from "../../../src/copy";
import { localDate } from "../../../src/local-time";
import type { Plan } from "../../../src/mobile/model";
import { minutes, type Trip } from "../../../src/mobile/planner";
import { Badge } from "../../ui";

export function dateLabel(plan: Plan) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: plan.zone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(plan.start);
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

export const wakeAt = (plan: Plan, trip: Trip) =>
  plan.pack !== undefined ? plan.pack - trip.breakfast * minutes : undefined;

export function Timeline({
  plan,
  dropOff,
  alarm,
  reminder,
}: {
  plan: Plan;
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
    ["Finish", plan.end],
    ["Home", plan.back],
  ];
  const zone = new Intl.DateTimeFormat("en-US", {
    timeZone: plan.zone,
    timeZoneName: "short",
  })
    .formatToParts(plan.start)
    .find((s) => s.type === "timeZoneName")?.value;
  return (
    <div className="trip-stack">
      {plan.place && <b>{plan.place}</b>}
      {(plan.room || plan.jersey) && (
        <span>
          {[
            plan.room && lockerRoomName(plan.room),
            plan.jersey &&
              (plan.jersey === "light"
                ? "Light jersey"
                : plan.jersey === "dark"
                  ? "Dark jersey"
                  : plan.jersey),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
      <dl className="trip-timeline" aria-label={`Trip times in ${plan.zone}`}>
        {times.map(([name, time]) =>
          time === undefined ? null : (
            <Fragment key={name}>
              <dt>{name}</dt>
              <dd>
                <time dateTime={new Date(time).toISOString()}>
                  {clock(plan, time)}
                  {name === start && zone && ` ${zone}`}
                </time>
              </dd>
            </Fragment>
          ),
        )}
      </dl>
      {plan.duties?.length ? <p>{plan.duties.join(" · ")}</p> : null}
      {alarm !== undefined && alarm > (plan.pack ?? plan.start) && (
        <Badge tone="warning">Alarm after packing time</Badge>
      )}
    </div>
  );
}
