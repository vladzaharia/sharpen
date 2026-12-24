import { AlarmClock, ExternalLink } from "lucide-react";
import { useState } from "react";
import {
  ConfirmDialog,
  Group,
  ListRow,
  RowList,
  Switch,
  toast,
} from "../../../packages/ui/src";
import type { Plan } from "../../../src/mobile/model";
import { Badge, Button } from "../../ui";
import { dayInWords } from "../player/next/words";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { Refusal, SWITCHES } from "./setting-row";
import { afterPacking, clock, wakeAt } from "./timeline";
import { PlanSign, planName } from "./trip-list";

type Wake = { id: string; plan?: Plan; time: number; on: boolean };

/** One alarm for each trip ahead. An alarm of a trip that is gone can still be cancelled. */
export function Alarms({
  phone: { status, supports, settings },
  options,
  now,
  blocked,
  command: { pending, failedAction, problem, run },
}: {
  phone: Phone;
  options: Plan[];
  now: number;
  blocked: boolean;
  command: ReturnType<typeof useCommand>;
}) {
  const [asked, ask] = useState<Wake>();
  const [cancelling, cancel] = useState<Wake>();
  const real = supports("wake");
  if (!real && !supports("wakeReminder")) return null;
  const kind = real ? "Alarm" : "Reminder";
  const set = status?.alarms ?? [];
  const wakes: Wake[] = options.flatMap((plan) => {
    const mine = set.find((alarm) => alarm.plan === plan.id);
    const time = mine?.time ?? wakeAt(plan, settings.trip);
    if (time === undefined || (!mine && (!plan.confirmed || time <= now)))
      return [];
    return [{ id: plan.id, plan, time, on: !!mine }];
  });
  for (const { plan, time } of set)
    if (!options.some(({ id }) => id === plan))
      wakes.push({ id: plan, time, on: true });
  if (!wakes.length && !supports("clock")) return null;
  const at = ({ plan, time }: Wake) =>
    plan
      ? clock(plan, time)
      : new Intl.DateTimeFormat("en-US", {
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        }).format(time);
  const turn = async (wake: Wake, on: boolean) => {
    ask(wake);
    const reply = await run(
      "wake",
      on
        ? { plan: wake.id, time: wake.time, enabled: true }
        : { plan: wake.id, enabled: false },
    );
    cancel(undefined);
    if (reply?.ok)
      toast(
        on ? `${kind} set for ${at(wake)}.` : `${kind} cancelled.`,
        "neutral",
      );
  };
  return (
    <Group name={real ? "Alarms" : "Wake reminders"}>
      <RowList label={real ? "Alarms" : "Wake reminders"} cells={SWITCHES}>
        {wakes.map((wake) => {
          const { id, plan, on } = wake;
          const mine = asked?.id === id;
          return (
            <ListRow
              key={id}
              item={id}
              lead={
                plan ? <PlanSign plan={plan} /> : <AlarmClock aria-hidden />
              }
              name={at(wake)}
              meta={
                mine && failedAction === "wake" && problem ? (
                  <Refusal>{problem}</Refusal>
                ) : plan ? (
                  <>
                    {`${planName(plan)}, ${dayInWords(plan.start / 1000, now / 1000, plan.zone)}`}
                    {afterPacking(plan, wake.time) && (
                      <Badge tone="warning">Alarm after packing time</Badge>
                    )}
                  </>
                ) : undefined
              }
              action={
                <Switch
                  label={`${kind} at ${at(wake)}${plan ? `, ${planName(plan)}` : ""}`}
                  hideLabel
                  checked={on}
                  pending={mine && pending === "wake"}
                  disabled={blocked && !(mine && pending === "wake")}
                  onCheckedChange={(next) =>
                    next ? void turn(wake, true) : cancel(wake)
                  }
                />
              }
            />
          );
        })}
      </RowList>
      {supports("clock") && set.length > 0 && (
        <div className="device-trip-settings__more">
          <Button disabled={blocked} onClick={() => void run("clock", {})}>
            <ExternalLink aria-hidden /> Open Clock
          </Button>
          {failedAction === "clock" && problem && <Refusal>{problem}</Refusal>}
        </div>
      )}
      {cancelling && (
        <ConfirmDialog
          title={real ? "Cancel the alarm?" : "Cancel the reminder?"}
          confirm={real ? "Cancel alarm" : "Cancel reminder"}
          cancel="Keep it"
          tone="danger"
          busy={pending === "wake"}
          onConfirm={() => void turn(cancelling, false)}
          onClose={() => cancel(undefined)}
        >
          Nothing will wake you for this one.
        </ConfirmDialog>
      )}
    </Group>
  );
}
