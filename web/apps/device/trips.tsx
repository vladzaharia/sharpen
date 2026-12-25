import { ArrowUpRight, CalendarPlus, Radio, RefreshCw } from "lucide-react";
import { Fragment } from "react";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { Button, InFlight } from "../../ui";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { canFollow, followLabel } from "./plans";
import { Timeline } from "./timeline";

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

export function Trips({
  plan,
  agenda,
  snapshot,
  phone,
  command,
  blocked,
}: {
  plan?: Plan;
  agenda: Agenda;
  snapshot: Snapshot;
  phone: Phone;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
}) {
  const { status, supports } = phone;
  const { pending, run, setProblem } = command;
  const follows = !!plan && status?.following === plan.id;
  const active = plan && !plan.final && plan.end > snapshot.at;
  return (
    <>
      {plan && (
        <Fragment key={plan.id}>
          <Timeline
            plan={plan}
            now={snapshot.at}
            gameDay={supports("gameDay")}
            dropOff={dropOff(plan, agenda)}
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
            {active && plan.place && supports("directions") && (
              <Button
                disabled={blocked}
                onClick={() => void run("directions", { plan: plan.id })}
              >
                Directions <ArrowUpRight size={16} aria-hidden />
              </Button>
            )}
          </div>
          {active &&
            supports("save") &&
            (!status?.calendar || !plan.include) && (
              <Button
                disabled={blocked}
                onClick={() => void run("save", { plan: plan.id })}
              >
                <CalendarPlus size={17} aria-hidden />
                Add to calendar
              </Button>
            )}
        </Fragment>
      )}
      <div className="trip-actions trip-manage">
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
