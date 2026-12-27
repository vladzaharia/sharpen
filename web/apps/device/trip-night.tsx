import {
  AlarmClock,
  CalendarPlus,
  Car,
  Clock3,
  RefreshCw,
  Settings2,
} from "lucide-react";
import type { CSSProperties } from "react";
import { Group, ListRow, RowList } from "../../../packages/ui/src";
import { dutyHeading } from "../../../src/copy";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { Touches } from "../../shell/side";
import { Badge } from "../../ui";
import { ROW } from "../player/rows";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { afterPacking, clock, wakeAt } from "./timeline";
import { TripRow } from "./trip-list";
import { type Part, type Stop, short } from "./trip-words";

/** The skates that are dropped off between the door of the rink and the ice. */
export function dropOff(plan: Plan, agenda: Agenda) {
  if (plan.kind !== "game" && plan.kind !== "practice") return;
  const linked = agenda.entries.find((e) => e.plan.id === plan.id)?.gameId;
  if (!linked) return;
  return agenda.entries.find(
    (e) =>
      e.gameId === linked &&
      e.plan.kind === "sharpening" &&
      e.plan.confirmed &&
      !e.plan.cancelled &&
      e.plan.start < plan.start &&
      e.plan.start >= (plan.arrive ?? plan.start),
  )?.plan.start;
}

/** Everything that this trip touches: the night to scale, what the phone does, the other trips. */
export function TripPane({
  plan,
  stops,
  now,
  at,
  look,
  phone,
  agenda,
  snapshot,
  command,
  blocked,
  others,
  choose,
  times,
  list,
}: {
  plan: Plan;
  stops: Stop[];
  now: number;
  /** The moment that the road stands on. */
  at: number;
  look: (part: Part, at: number) => void;
  phone: Phone;
  agenda: Agenda;
  snapshot: Snapshot;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  others: Plan[];
  choose: (id: string) => void;
  /** Not on the settings themselves. */
  times?: () => void;
  /** Every trip, where there are more than fit here. */
  list: () => void;
}) {
  const current = stops.findLast((stop) => stop.at <= at) ?? stops[0];
  const skates = dropOff(plan, agenda);
  return (
    <Touches
      of="trip"
      title="Details"
      paint="accent"
      fact={
        plan.back === undefined ? undefined : `Home ${short(plan, plan.back)}`
      }
    >
      <h2 className="device-trip__head">The night</h2>
      <ol className="device-trip__night">
        {stops.map((stop) => (
          <li
            key={stop.name}
            data-past={stop.at < now && stop !== current ? "" : undefined}
            aria-current={stop === current ? "step" : undefined}
            style={
              { "--lasts": Math.min(stop.lasts ?? 0, 30) } as CSSProperties
            }
          >
            <time dateTime={new Date(stop.at).toISOString()}>
              {short(plan, stop.at)}
            </time>
            <div>
              <button type="button" onClick={() => look(stop.part, stop.at)}>
                <b>{stop.name}</b>
              </button>
              {stop.fact && !/ drive$/.test(stop.fact) && (
                <small>{stop.fact}</small>
              )}
              {stop.name === "Arrive" && skates !== undefined && (
                <small>Skate drop-off {short(plan, skates)}</small>
              )}
              {stop.name === "Arrive" &&
                plan.end > now &&
                !!plan.duties?.length && (
                  <small>
                    {dutyHeading(plan.duties.length)} · {plan.duties.join(", ")}
                  </small>
                )}
            </div>
            {!!stop.lasts && (
              <em>
                {stop.lasts} min
                {/ drive$/.test(stop.fact ?? "") && " drive"}
              </em>
            )}
          </li>
        ))}
      </ol>
      <WithPhone
        plan={plan}
        now={now}
        phone={phone}
        agenda={agenda}
        snapshot={snapshot}
        command={command}
        blocked={blocked}
        times={times}
      />
      {others.length > 0 && (
        <Group name="Other trips">
          <RowList label="Other trips" cells={ROW}>
            {others.slice(0, 4).map((other) => (
              <TripRow
                key={other.id}
                plan={other}
                now={now}
                choose={choose}
                disabled={!!command.pending}
              />
            ))}
            {others.length > 4 && (
              <ListRow
                lead={<Car aria-hidden />}
                name="All trips"
                open={
                  <button
                    type="button"
                    disabled={!!command.pending}
                    onClick={list}
                  />
                }
              />
            )}
          </RowList>
        </Group>
      )}
    </Touches>
  );
}

const when = (time: number, zone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(time);

/** What the phone does for this trip. A phone shows only what it can do. */
export function WithPhone({
  plan,
  now,
  phone,
  agenda,
  snapshot,
  command,
  blocked,
  times,
}: {
  plan?: Plan;
  now: number;
  phone: Phone;
  agenda: Agenda;
  snapshot: Snapshot;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  /** Not on the settings themselves. */
  times?: () => void;
}) {
  const { status, supports, settings } = phone;
  const { pending, run, setProblem } = command;
  const active = plan && !plan.final && plan.end > now;
  const mine = active
    ? status?.alarms?.find((alarm) => alarm.plan === plan.id)
    : undefined;
  const others =
    status?.alarms?.filter((alarm) => alarm !== mine || !plan?.confirmed) ?? [];
  const wake = active ? wakeAt(plan, settings.trip) : undefined;
  const canWake =
    active &&
    (supports("wake") || supports("wakeReminder")) &&
    plan.confirmed &&
    wake !== undefined &&
    (mine !== undefined || wake > now);
  const save =
    active && supports("save") && (!status?.calendar || !plan.include);
  const button = (act: () => void) => (
    <button type="button" disabled={blocked} onClick={act} />
  );
  return (
    <Group name="With you">
      <RowList label="With you" cells={ROW}>
        {canWake && (
          <ListRow
            lead={<AlarmClock aria-hidden />}
            name={
              mine
                ? mine.reminder
                  ? "Cancel reminder"
                  : "Cancel alarm"
                : supports("wake")
                  ? "Alarm"
                  : "Wake reminder"
            }
            meta={
              <>
                {clock(plan, mine?.time ?? wake)}
                {afterPacking(plan, mine?.time ?? wake) && (
                  <Badge tone="warning">Alarm after packing time</Badge>
                )}
              </>
            }
            open={button(
              () =>
                void run(
                  "wake",
                  mine
                    ? { plan: plan.id, enabled: false }
                    : { plan: plan.id, time: wake, enabled: true },
                ),
            )}
          />
        )}
        {save && (
          <ListRow
            lead={<CalendarPlus aria-hidden />}
            name="Add to calendar"
            open={button(() => void run("save", { plan: plan.id }))}
          />
        )}
        {others.map((alarm) => {
          const other = snapshot.plans.find(({ id }) => id === alarm.plan);
          return (
            <ListRow
              key={alarm.plan}
              item={alarm.plan}
              lead={<AlarmClock aria-hidden />}
              name={alarm.reminder ? "Cancel reminder" : "Cancel alarm"}
              meta={[other?.title, when(alarm.time, other?.zone ?? agenda.zone)]
                .filter(Boolean)
                .join(", ")}
              open={button(
                () => void run("wake", { plan: alarm.plan, enabled: false }),
              )}
            />
          );
        })}
        {supports("clock") && (!plan || active || others.length > 0) && (
          <ListRow
            lead={<Clock3 aria-hidden />}
            name="Review alarms in Clock"
            open={button(() => void run("clock", {}))}
          />
        )}
        {times && (
          <ListRow
            lead={<Settings2 aria-hidden />}
            name="Trip settings"
            open={<button type="button" disabled={!!pending} onClick={times} />}
          />
        )}
        <ListRow
          lead={<RefreshCw aria-hidden />}
          name="Refresh"
          open={
            <button
              type="button"
              aria-busy={phone.refreshing || undefined}
              disabled={!!pending || phone.refreshing}
              onClick={() => {
                setProblem("");
                phone.refresh();
              }}
            />
          }
        />
      </RowList>
    </Group>
  );
}
