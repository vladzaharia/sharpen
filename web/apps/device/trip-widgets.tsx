import { Footprints, IceSkate, TrafficCone } from "lucide-react";
import type { ReactNode } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import type { Agenda, Plan } from "../../../src/mobile/model";
import { Task } from "../../shell/side";
import { Button } from "../../ui";
import { weekday } from "../player/next/words";
import { ROW } from "../player/rows";
import { type Feature, widgetChoices } from "./bridge";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { Refusal } from "./setting-row";
import { PlanSign } from "./trip-list";
import { short } from "./trip-words";

/** What each one looks like on the home screen, with the reader's own next trip in it. */
function Look({ of, plan }: { of: Feature; plan?: Plan }) {
  const sign = plan ? <PlanSign plan={plan} /> : <Footprints aria-hidden />;
  const face: [string, ReactNode, ReactNode] =
    of === "widget"
      ? [
          plan?.leave === undefined ? "Next" : "Leave",
          plan && short(plan, plan.leave ?? plan.start),
          sign,
        ]
      : of === "widgetSchedule"
        ? [
            plan ? weekday(plan.start / 1000, plan.zone) : "Schedule",
            plan &&
              new Intl.DateTimeFormat("en-US", {
                timeZone: plan.zone,
                day: "numeric",
              }).format(plan.start),
            sign,
          ]
        : of === "widgetKit"
          ? ["My kit", null, <IceSkate key="kit" aria-hidden />]
          : ["My plan", null, <TrafficCone key="plan" aria-hidden />];
  return (
    <span className="device-settings__look" data-of={of} aria-hidden="true">
      <small>{face[0]}</small>
      <b>{face[1]}</b>
      {face[2]}
    </span>
  );
}

/** The widgets that this phone can put on its home screen. */
export function Widgets({
  agenda,
  plan,
  supports,
  blocked,
  command,
  close,
}: {
  agenda: Agenda;
  plan?: Plan;
  supports: Phone["supports"];
  blocked: boolean;
  command: ReturnType<typeof useCommand>;
  close: () => void;
}) {
  const { pending, failedAction, problem, run } = command;
  return (
    <Task title="Widgets" onClose={close} busy={!!pending}>
      <div className="device-settings__widgets">
        <RowList label="Widgets" cells={ROW}>
          {widgetChoices(agenda.app, supports).map(({ value, label }) => (
            <ListRow
              key={value}
              lead={<Look of={value} plan={plan} />}
              name={label}
              meta={
                failedAction === value && problem ? (
                  <Refusal>{problem}</Refusal>
                ) : undefined
              }
              action={
                <Button
                  aria-label={`Add ${label}`}
                  aria-busy={pending === value || undefined}
                  disabled={blocked && pending !== value}
                  onClick={() => void run(value, {})}
                >
                  Add
                </Button>
              }
            />
          ))}
        </RowList>
      </div>
    </Task>
  );
}
