import { ArrowUpRight, CalendarPlus, Radio, RefreshCw } from "lucide-react";
import { ListRow, RowList } from "../../../packages/ui/src";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { ROW } from "../player/rows";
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
  const save =
    active && supports("save") && (!status?.calendar || !plan.include);
  const button = (act: () => void) => (
    <button type="button" disabled={blocked} onClick={act} />
  );
  return (
    <>
      {plan && (
        <Timeline
          key={plan.id}
          plan={plan}
          now={snapshot.at}
          gameDay={supports("gameDay")}
          dropOff={dropOff(plan, agenda)}
        />
      )}
      <div className="phone-rows">
        <RowList label="Trip" cells={ROW}>
          {plan && canFollow(plan, snapshot, phone) && (
            <ListRow
              lead={<Radio aria-hidden />}
              name={follows ? "Stop following" : followLabel(phone, plan)}
              open={button(
                () => void run("follow", { plan: plan.id, enabled: !follows }),
              )}
            />
          )}
          {active && plan.place && supports("directions") && (
            <ListRow
              lead={<ArrowUpRight aria-hidden />}
              name="Directions"
              open={button(() => void run("directions", { plan: plan.id }))}
            />
          )}
          {save && (
            <ListRow
              lead={<CalendarPlus aria-hidden />}
              name="Add to calendar"
              open={button(() => void run("save", { plan: plan.id }))}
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
      </div>
    </>
  );
}
