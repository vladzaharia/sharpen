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
  IconButton,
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
import { menu, type PreferencePage, useCommand } from "./phone";
import { Filters, TravelForm } from "./preferences";
import { clock, planLabel, Timeline, wakeAt } from "./timeline";

const optionsByPage = {
  calendar: ["calendar"],
  alerts: ["alerts", "reminders"],
  device: ["background", "search"],
} as const;

export default function PhoneSettings({
  phone,
  chosen,
  initial,
  close,
}: {
  phone: Phone;
  chosen?: string;
  initial: PreferencePage;
  close: () => void;
}) {
  const { snapshot, agenda, settings, status, supports } = phone;
  const [selected, setSelected] = useState(chosen);
  const [page, setPage] = useState(initial);
  const { run, pending, problem, setProblem } = useCommand(phone);
  const move = (to: PreferencePage) => {
    setProblem("");
    setPage(to);
  };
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
  const others = status?.alarms?.filter(
    (a) => a !== schedule || !plan?.confirmed,
  );
  const alarm = schedule?.time;
  const wake = plan && wakeAt(plan, settings.trip);
  const follow = plan && status?.following === plan.id;
  const blocked =
    !!pending ||
    phone.failed ||
    !loaded ||
    (phone.native && phone.checkedAt !== now);
  const save = (value: Preferences) => {
    if (!phone.save(value)) return setProblem("Couldn’t save on this device.");
    setProblem("");
    if (page === "times" || page === "filters") {
      if (page === initial) close();
      else move(initial);
    }
  };
  const prompts = {
    calendar: [
      "Keep my calendar updated",
      "Add selected events to your phone calendar and update them when plans change.",
    ],
    reminders: [
      "Add my duties to Reminders",
      "Create a reminder for each assigned duty.",
    ],
    alerts: [
      "Trip alerts",
      player
        ? "Get notified about changes, replies, duties and when to leave."
        : "Get notified about schedule changes and when to leave.",
    ],
    background: [
      "Refresh in the background",
      "Update trips while the app is closed. Shares trip minutes and calendar filters with Sharpen.",
    ],
    search: [
      "Search for rinks and rules",
      "Include rinks and rulebook entries in phone search.",
    ],
  } as const;
  const preferences =
    page === "calendar" || page === "alerts" || page === "device"
      ? optionsByPage[page]
      : [];
  const chooser = options.length > 0 && (
    <SelectField
      label="Upcoming plans"
      hideLabel
      value={plan?.id ?? ""}
      options={options.map((p) => ({ value: p.id, label: planLabel(p) }))}
      onValueChange={(id) => {
        setSelected(id);
        setProblem("");
      }}
    />
  );
  const estimate =
    plan?.place && plan.arrive && plan.arrive > now && supports("drive") ? (
      <Drive
        key={plan.id}
        phone={phone}
        plan={plan}
        blocked={blocked}
        save={(next) => {
          if (!phone.save(next))
            return setProblem("Couldn’t save on this device.");
          setProblem("");
        }}
        run={run}
      />
    ) : null;
  const stopChecking = async () => {
    // An empty list with enabled=false explicitly forgets the selected
    // calendars. Ordinary private reads always send one or more ranges.
    const result = await run("conflicts", { enabled: false, ranges: [] });
    if (result?.ok) save({ ...settings, check: false });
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
      titleContent={
        page !== initial && (
          <div className="trip-heading">
            <IconButton
              label={`Back to ${menu[initial]}`}
              variant="quiet"
              disabled={!!pending}
              onClick={() => move(initial)}
            >
              <ArrowLeft size={18} aria-hidden />
            </IconButton>
            <span className="display" aria-hidden>
              {menu[page]}
            </span>
          </div>
        )
      }
      onClose={close}
      busy={!!pending}
      className="phone-sheet"
    >
      <link rel="stylesheet" href={styles} precedence="trip" />
      <div className="trip-stack" key={page}>
        {page === "kit" ? (
          <Tags />
        ) : phone.unavailable ? (
          <Empty>{phone.unavailable}</Empty>
        ) : page === "times" ? (
          <>
            {supports("drive") && loaded && !phone.failed && (
              <div className="trip-stack">
                <h3>Drive from here</h3>
                {chooser}
                {estimate ?? (
                  <p className="trip-explanation">
                    Choose an upcoming trip with a rink to estimate the drive.
                  </p>
                )}
              </div>
            )}
            <TravelForm settings={settings} save={save} pending={!!pending} />
          </>
        ) : !loaded && phone.loading ? (
          <Pending />
        ) : !loaded || phone.failed ? (
          <Failure
            error={new Error("Couldn’t refresh trips.")}
            retry={phone.refresh}
          />
        ) : page === "filters" ? (
          <Filters settings={settings} agenda={agenda} save={save} />
        ) : page === "ice" ? (
          <FindIce phone={phone} agenda={agenda} snapshot={snapshot} />
        ) : page === "trips" ? (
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
                {chooser}
                {plan ? (
                  <>
                    <Timeline
                      plan={plan}
                      dropOff={drop}
                      alarm={alarm}
                      reminder={schedule?.reminder}
                    />
                    {estimate}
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
            {player && others?.length ? (
              <div className="trip-stack">
                <h3>
                  {schedule && plan?.confirmed ? "Other wake-ups" : "Wake-ups"}
                </h3>
                <ul className="trip-options trip-wakeups">
                  {others.map((entry) => {
                    const game = snapshot.plans.find(
                      (p) => p.id === entry.plan,
                    );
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
                            void run("wake", {
                              plan: entry.plan,
                              enabled: false,
                            })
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
            <div className="actions">
              <Button disabled={!!pending} onClick={() => move("times")}>
                {menu.times}
              </Button>
              {player && supports("clock") && (
                <Button
                  disabled={blocked}
                  onClick={() => void run("clock", {})}
                >
                  Review alarms in Clock
                  <ArrowUpRight size={16} aria-hidden />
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
                <RefreshCw size={16} aria-hidden /> Refresh
              </Button>
            </div>
          </>
        ) : (
          <div className="trip-options">
            {preferences.map(
              (action) =>
                supports(action) && (
                  <div key={action} className="trip-stack">
                    <Switch
                      label={prompts[action][0]}
                      checked={!!status?.[action]}
                      pending={pending === action}
                      disabled={blocked}
                      onCheckedChange={(enabled) =>
                        void run(action, { enabled })
                      }
                    />
                    <small>{prompts[action][1]}</small>
                    {action === "calendar" && (
                      <div>
                        <Button
                          disabled={!!pending}
                          onClick={() => move("filters")}
                        >
                          {menu.filters}
                        </Button>
                      </div>
                    )}
                  </div>
                ),
            )}
            {page === "calendar" && player && supports("conflicts") && (
              <div className="trip-stack">
                <Switch
                  label="Check private calendar conflicts"
                  checked={settings.check}
                  disabled={blocked}
                  pending={pending === "conflicts"}
                  onCheckedChange={(enabled) =>
                    enabled ? void check() : void stopChecking()
                  }
                />
                <small>
                  Check for busy times on this phone. Your calendar details stay
                  private.
                </small>
                {settings.check && (
                  <div>
                    <Button disabled={blocked} onClick={() => void check()}>
                      Choose calendars
                    </Button>
                  </div>
                )}
              </div>
            )}
            {page === "device" && supports("widget") && (
              <div className="actions">
                <Button
                  disabled={blocked}
                  onClick={() => void run("widget", {})}
                >
                  Add widget
                </Button>
              </div>
            )}
          </div>
        )}
        {problem && <Notice tone="error">{problem}</Notice>}
      </div>
    </Sheet>
  );
}
