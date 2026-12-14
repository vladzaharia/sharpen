import { ArrowLeft, ArrowUpRight, RefreshCw } from "lucide-react";
import { useState } from "react";
import { nativeClient } from "../../../src/core/native-client";
import {
  checkRange,
  nextPlan,
  type Preferences,
} from "../../../src/mobile/planner";
import {
  Button,
  Empty,
  Failure,
  Notice,
  Pending,
  SelectField,
  Sheet,
  Switch,
  toast,
} from "../../ui";
import { failureText } from "./bridge";
import type { Phone } from "./context";
import styles from "./device.css?url";
import { Drive } from "./drive";
import { FindIce } from "./find-ice";
import { Tags } from "./kit";
import { useCommand } from "./phone";
import { Filters, TravelForm } from "./preferences";
import { clock, planLabel, Timeline, wakeAt } from "./timeline";

const menu = {
  main: "Phone",
  times: "Travel and changing",
  filters: "Calendar choices",
  ice: "Find ice",
  kit: "Bag and rink tags",
};
const preferences = [
  "calendar",
  "alerts",
  "reminders",
  "background",
  "search",
] as const;
export default function PhoneSettings({
  phone,
  chosen,
  close,
}: {
  phone: Phone;
  chosen?: string;
  close: () => void;
}) {
  const { snapshot, agenda, settings, status, supports } = phone;
  const [selected, setSelected] = useState(chosen);
  const [page, setPage] = useState<keyof typeof menu>("main");
  const { run, pending, problem, setProblem } = useCommand(phone);
  const loaded = !!snapshot && !!agenda;
  const player = agenda?.app === "player";
  const now = snapshot?.at ?? 0;
  const options =
    snapshot?.plans.filter(
      (p) => !p.cancelled && p.end > now && p.kind !== "busy",
    ) ?? [];
  const plan = selected
    ? options.find((p) => p.id === selected)
    : ((snapshot && nextPlan(snapshot, now)) ?? options[0]);
  const linked =
    plan && agenda?.entries.find((e) => e.plan.id === plan.id)?.gameId;
  const drop =
    linked && (plan?.kind === "game" || plan?.kind === "practice")
      ? agenda?.entries.find(
          (e) =>
            e.gameId === linked &&
            e.plan.kind === "sharpening" &&
            e.plan.confirmed &&
            !e.plan.cancelled &&
            e.plan.start < plan.start &&
            e.plan.start >= (plan.arrive ?? plan.start),
        )?.plan.start
      : undefined;
  const schedule = status?.alarms?.find((a) => a.plan === plan?.id);
  const alarm = schedule?.time;
  const wake = plan && wakeAt(plan, settings.trip);
  const follow = plan && status?.following === plan.id;
  const blocked =
    !!pending || phone.failed || !loaded || phone.checkedAt !== now;
  const save = (value: Preferences) => {
    if (!phone.save(value)) return setProblem("Couldn’t save on this device.");
    setProblem("");
    setPage("main");
  };
  const labels = {
    calendar: "Keep my calendar updated",
    reminders: "Add my duties to Reminders",
    alerts: player
      ? "Changes, replies, duties and departures"
      : "Schedule changes and departures",
    background: "Refresh in the background",
    search: "Show rinks and rules in phone search",
  };
  const check = async () => {
    if (!agenda) return;
    const result = await run("conflicts", {
      enabled: true,
      ranges: plan ? [checkRange(plan, agenda.entries)] : [],
    });
    if (!result?.ok) return;
    save({ ...settings, check: true });
    if (plan && result.busy)
      toast(
        result.busy.includes(plan.id)
          ? "Your calendar is busy during this trip."
          : "No calendar conflict for this trip.",
        "neutral",
      );
  };
  return (
    <Sheet
      title={menu[page]}
      onClose={close}
      busy={!!pending}
      className="phone-sheet"
    >
      <link rel="stylesheet" href={styles} precedence="trip" />
      <div className="trip-stack" key={page}>
        {page !== "main" && (
          <div>
            <Button
              variant="quiet"
              onClick={() => {
                setProblem("");
                setPage("main");
              }}
            >
              <ArrowLeft size={16} aria-hidden /> Phone
            </Button>
          </div>
        )}
        {!loaded && phone.loading ? (
          <Pending />
        ) : !loaded || phone.failed ? (
          <Failure
            error={new Error("Couldn’t refresh plans.")}
            retry={phone.refresh}
          />
        ) : page === "times" ? (
          <TravelForm settings={settings} save={save} />
        ) : page === "filters" ? (
          <Filters settings={settings} agenda={agenda} save={save} />
        ) : page === "ice" ? (
          <FindIce phone={phone} agenda={agenda} snapshot={snapshot} />
        ) : page === "kit" ? (
          <Tags />
        ) : (
          <>
            {status && !status.ok && (
              <Failure
                error={
                  new Error(
                    failureText(status.error) || "Couldn’t refresh plans.",
                  )
                }
                retry={phone.refresh}
              />
            )}
            {snapshot.incomplete?.length ? (
              <Notice tone="warning">Some plans couldn’t be refreshed.</Notice>
            ) : null}
            {options.length ? (
              <>
                <SelectField
                  label="Upcoming plans"
                  hideLabel
                  value={plan?.id ?? ""}
                  options={options.map((p) => ({
                    value: p.id,
                    label: planLabel(p),
                  }))}
                  onValueChange={(id) => {
                    setSelected(id);
                    setProblem("");
                  }}
                />
                {plan ? (
                  <>
                    <Timeline
                      plan={plan}
                      dropOff={drop}
                      alarm={alarm}
                      reminder={schedule?.reminder}
                    />
                    {plan.place &&
                      plan.arrive &&
                      plan.arrive > now &&
                      supports("drive") && (
                        <Drive
                          key={plan.id}
                          phone={phone}
                          plan={plan}
                          blocked={blocked}
                          save={save}
                          run={run}
                        />
                      )}
                    <div className="actions">
                      {plan.place && supports("directions") && (
                        <Button
                          disabled={blocked}
                          onClick={() =>
                            void run("directions", { plan: plan.id })
                          }
                        >
                          Directions
                          <ArrowUpRight size={16} aria-hidden />
                        </Button>
                      )}
                      {supports("save") &&
                        (!status?.calendar || !plan.include) && (
                          <Button
                            disabled={blocked}
                            onClick={() => void run("save", { plan: plan.id })}
                          >
                            Save once
                          </Button>
                        )}
                      {player &&
                        supports("follow") &&
                        plan.confirmed &&
                        (plan.kind === "game" || plan.kind === "practice") &&
                        (follow ||
                          (plan.start > now &&
                            plan.start <= snapshot.expires &&
                            (nativeClient(navigator.userAgent)?.platform !==
                              "iOS" ||
                              supports("scheduleFollow") ||
                              plan.start <= now + 8 * 3600_000))) && (
                          <Button
                            disabled={blocked}
                            onClick={() =>
                              void run("follow", {
                                plan: plan.id,
                                enabled: !follow,
                              })
                            }
                          >
                            {follow ? "Stop following" : "Follow trip"}
                          </Button>
                        )}
                      {player &&
                        (supports("wake") || supports("wakeReminder")) &&
                        plan.confirmed &&
                        wake !== undefined &&
                        (alarm !== undefined ? (
                          <Button
                            disabled={blocked}
                            onClick={() =>
                              void run("wake", {
                                plan: plan.id,
                                enabled: false,
                              })
                            }
                          >
                            {schedule?.reminder
                              ? "Cancel reminder"
                              : "Cancel alarm"}
                          </Button>
                        ) : (
                          wake > now && (
                            <Button
                              disabled={blocked}
                              onClick={() =>
                                void run("wake", {
                                  plan: plan.id,
                                  time: wake,
                                  enabled: true,
                                })
                              }
                            >
                              {supports("wake") ? "Alarm" : "Wake reminder"} ·{" "}
                              {clock(plan, wake)}
                            </Button>
                          )
                        ))}
                    </div>
                  </>
                ) : (
                  <Empty>That plan changed. Choose another.</Empty>
                )}
              </>
            ) : (
              <Empty>No upcoming plans.</Empty>
            )}
            <div className="actions">
              <Button onClick={() => setPage("times")}>{menu.times}</Button>
              {player && (
                <Button onClick={() => setPage("ice")}>{menu.ice}</Button>
              )}
            </div>
            <div className="trip-options">
              {preferences.map(
                (action) =>
                  supports(action) && (
                    <div key={action} className="trip-stack">
                      <Switch
                        label={labels[action]}
                        checked={!!status?.[action]}
                        pending={pending === action}
                        disabled={blocked}
                        onCheckedChange={(enabled) =>
                          void run(action, { enabled })
                        }
                      />
                      {action === "calendar" && (
                        <div>
                          <Button onClick={() => setPage("filters")}>
                            {menu.filters}
                          </Button>
                        </div>
                      )}
                      {action === "background" && (
                        <small>
                          Shares trip minutes and calendar filters with Sharpen.
                        </small>
                      )}
                    </div>
                  ),
              )}
              {player && supports("conflicts") && (
                <div className="trip-stack">
                  <Switch
                    label="Check private calendar conflicts"
                    checked={settings.check}
                    disabled={blocked}
                    pending={pending === "conflicts"}
                    onCheckedChange={(enabled) =>
                      enabled
                        ? void check()
                        : save({ ...settings, check: false })
                    }
                  />
                  {settings.check && (
                    <div>
                      <Button disabled={blocked} onClick={() => void check()}>
                        Choose calendars
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="actions">
              {supports("widget") && (
                <Button
                  disabled={blocked}
                  onClick={() => void run("widget", {})}
                >
                  Add widget
                </Button>
              )}
              {player && (
                <Button onClick={() => setPage("kit")}>{menu.kit}</Button>
              )}
              <Button
                disabled={!!pending || phone.refreshing}
                onClick={() => {
                  setProblem("");
                  phone.refresh();
                }}
              >
                <RefreshCw size={16} aria-hidden /> Refresh
              </Button>
            </div>
          </>
        )}
        {problem && <Notice tone="error">{problem}</Notice>}
      </div>
    </Sheet>
  );
}
