import {
  AlarmClock,
  ArrowUpRight,
  CalendarPlus,
  Navigation,
  Radio,
  RefreshCw,
  Timer,
} from "lucide-react";
import { Fragment } from "react";
import { Disclosure, ListRow, RowList } from "../../../packages/ui/src";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { Button, InFlight } from "../../ui";
import type { Phone } from "./context";
import { menu, type useCommand } from "./phone";
import { canEstimate, canFollow, followLabel } from "./plans";
import { clock, Timeline, wakeAt } from "./timeline";

function dropOff(plan: Plan, agenda: Agenda) {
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

type TripToolsProps = {
  plan: Plan;
  phone: Phone;
  snapshot: Snapshot;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
};
function TripTools({
  plan,
  phone,
  snapshot,
  command,
  blocked,
}: TripToolsProps) {
  const { run } = command;
  const { status, supports, settings } = phone;
  const schedule = status?.alarms?.find((a) => a.plan === plan.id);
  const alarm = schedule?.time;
  const wake = wakeAt(plan, settings.trip);
  const save = supports("save") && (!status?.calendar || !plan.include);
  const player = phone.agenda?.app === "player";
  const canWake =
    player &&
    (supports("wake") || supports("wakeReminder")) &&
    plan.confirmed &&
    wake !== undefined &&
    (alarm !== undefined || wake > snapshot.at);
  if (!canWake)
    return save ? (
      <Button
        disabled={blocked}
        onClick={() => void run("save", { plan: plan.id })}
      >
        <CalendarPlus size={17} aria-hidden />
        Add to calendar
      </Button>
    ) : null;
  const title = save ? "Calendar and alerts" : "Alerts";
  const wakeLabel = supports("wake") ? "Alarm" : "Wake reminder";
  return (
    <Disclosure
      className="trip-steps trip-extras"
      summary={
        <>
          <strong>{title}</strong>
          {alarm !== undefined ? (
            <span>
              {schedule?.reminder ? "Reminder" : "Alarm"} · {clock(plan, alarm)}
            </span>
          ) : null}
        </>
      }
    >
      <RowList label={title} cells={{ lead: true }}>
        <ListRow
          lead={<AlarmClock size={19} aria-hidden />}
          name={
            alarm !== undefined
              ? schedule?.reminder
                ? "Cancel reminder"
                : "Cancel alarm"
              : `${wakeLabel} · ${clock(plan, wake)}`
          }
          meta={
            alarm !== undefined
              ? `Wake up at ${clock(plan, alarm)}`
              : `Pack at ${clock(plan, plan.pack ?? plan.start)}`
          }
          open={
            <button
              type="button"
              disabled={blocked}
              onClick={() =>
                void run(
                  "wake",
                  alarm !== undefined
                    ? { plan: plan.id, enabled: false }
                    : { plan: plan.id, time: wake, enabled: true },
                )
              }
            />
          }
        />
        {save && (
          <ListRow
            lead={<CalendarPlus size={19} aria-hidden />}
            name="Add to calendar"
            meta="Save a copy you update yourself."
            open={
              <button
                type="button"
                disabled={blocked}
                onClick={() => void run("save", { plan: plan.id })}
              />
            }
          />
        )}
      </RowList>
    </Disclosure>
  );
}

export function Trips({
  plan,
  agenda,
  snapshot,
  phone,
  command,
  blocked,
  estimate,
  travel,
}: {
  plan?: Plan;
  agenda: Agenda;
  snapshot: Snapshot;
  phone: Phone;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  estimate: () => void;
  travel: () => void;
}) {
  const { status, supports } = phone;
  const { pending, run, setProblem } = command;
  const player = agenda.app === "player";
  const follows = !!plan && status?.following === plan.id;
  const active = plan && !plan.final && plan.end > snapshot.at;
  const schedule = status?.alarms?.find((a) => a.plan === plan?.id);
  const others = status?.alarms?.filter(
    (a) => a !== schedule || !plan?.confirmed,
  );
  const alarm = schedule?.time;
  return (
    <>
      {plan && (
        <Fragment key={plan.id}>
          <Timeline
            plan={plan}
            now={snapshot.at}
            gameDay={supports("gameDay")}
            dropOff={dropOff(plan, agenda)}
            alarm={alarm}
            reminder={schedule?.reminder}
          />
          <div className="trip-actions">
            {canFollow(plan, snapshot, phone) && (
              <Button
                disabled={blocked}
                onClick={() =>
                  void run("follow", { plan: plan.id, enabled: !follows })
                }
              >
                <Radio size={17} aria-hidden />
                {follows ? "Stop following" : followLabel(phone, plan)}
              </Button>
            )}
            {player && canEstimate(plan, snapshot.at) && (
              <Button disabled={!!pending} variant="primary" onClick={estimate}>
                <Navigation size={17} aria-hidden />
                {menu.drive}
              </Button>
            )}
            {active && plan.place && supports("directions") && (
              <Button
                disabled={blocked}
                onClick={() => void run("directions", { plan: plan.id })}
              >
                Directions <ArrowUpRight size={16} aria-hidden />
              </Button>
            )}
          </div>
          {active && (
            <TripTools
              plan={plan}
              phone={phone}
              snapshot={snapshot}
              command={command}
              blocked={blocked}
            />
          )}
        </Fragment>
      )}
      {player && others?.length ? (
        <div className="trip-stack">
          <h3>{schedule && plan?.confirmed ? "Other wake-ups" : "Wake-ups"}</h3>
          <ul className="trip-options trip-wakeups">
            {others.map((entry) => {
              const game = snapshot.plans.find((p) => p.id === entry.plan);
              const label = new Intl.DateTimeFormat("en-US", {
                timeZone: game?.zone ?? agenda.zone,
                weekday: "short",
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              }).format(entry.time);
              const action = entry.reminder
                ? "Cancel reminder"
                : "Cancel alarm";
              return (
                <li key={entry.plan}>
                  <div>
                    {game && <strong>{game.title}</strong>}
                    <time dateTime={new Date(entry.time).toISOString()}>
                      {label}
                    </time>
                  </div>
                  <Button
                    disabled={blocked}
                    aria-label={`${action} · ${label}`}
                    onClick={() =>
                      void run("wake", { plan: entry.plan, enabled: false })
                    }
                  >
                    {action}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {player && supports("clock") && (!plan || active || !!others?.length) && (
        <Button disabled={blocked} onClick={() => void run("clock", {})}>
          Review alarms in Clock <ArrowUpRight size={16} aria-hidden />
        </Button>
      )}
      <div className="trip-actions trip-manage">
        {player && (
          <Button variant="quiet" disabled={!!pending} onClick={travel}>
            <Timer size={17} aria-hidden />
            {menu.times}
          </Button>
        )}
        <Button
          variant="quiet"
          disabled={!!pending || phone.refreshing}
          onClick={() => {
            setProblem("");
            phone.refresh();
          }}
        >
          {phone.refreshing ? (
            <InFlight>Refresh</InFlight>
          ) : (
            <>
              <RefreshCw size={16} aria-hidden />
              Refresh
            </>
          )}
        </Button>
      </div>
    </>
  );
}
