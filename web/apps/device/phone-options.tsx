import { useId, useState } from "react";
import { nativeClient } from "../../../src/core/native-client";
import type { Agenda, Plan } from "../../../src/mobile/model";
import {
  calendarKinds,
  checkRange,
  type Preferences,
} from "../../../src/mobile/planner";
import { Button, Notice, SelectField, Switch } from "../../ui";
import { type Feature, widgetChoices } from "./bridge";
import type { Phone } from "./context";
import { menu, type useCommand } from "./phone";
import { planLabel } from "./timeline";

const optionsByPage = {
  calendar: ["calendar"],
  alerts: ["alerts", "reminders"],
  device: ["background", "search"],
} as const;

function choices(settings: Preferences, agenda: Agenda) {
  const count = agenda.teams.filter(
    (t) => settings.teamIds?.includes(t.id) ?? true,
  ).length;
  const teams =
    settings.teamIds === null
      ? "All teams"
      : count === 1
        ? "1 team"
        : `${count} teams`;
  const kinds = calendarKinds(agenda.app).filter((kind) =>
    settings.kinds.includes(kind),
  ).length;
  return [
    agenda.teams.length && teams,
    kinds === 1 ? "1 event type" : `${kinds} event types`,
    settings.confirmedOnly && "Confirmed only",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PhoneOptions({
  page,
  phone,
  agenda,
  plan,
  command,
  blocked,
  save,
  filters,
}: {
  page: keyof typeof optionsByPage;
  phone: Phone;
  agenda: Agenda;
  plan?: Plan;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  save: (prefs: Preferences) => boolean;
  filters: () => void;
}) {
  const id = useId();
  const [checkedTrip, setCheckedTrip] = useState<string>();
  const { status, supports, settings } = phone;
  const { run, pending, failedAction, problem, setProblem } = command;
  const [selection, selectWidget] = useState("widget");
  const widgets = widgetChoices(agenda.app, supports);
  const widget = (widgets.find((w) => w.value === selection) ?? widgets[0])
    ?.value;
  const feedback = (action: Feature, hint?: string) => (
    <div className="trip-stack" id={id + action}>
      {hint && <small>{hint}</small>}
      {failedAction === action && <Notice tone="error">{problem}</Notice>}
    </div>
  );
  const player = agenda.app === "player";
  const prompts = {
    calendar: [
      "Keep my calendar updated",
      "Add events to your phone calendar and update them when plans change.",
    ],
    reminders: [
      "Add my duties to Reminders",
      "Get a reminder for each duty you’re assigned.",
    ],
    alerts: [
      player ? "Trip alerts" : "Schedule alerts",
      player
        ? "Get alerts for schedule changes, replies, duties and when to leave."
        : "Get alerts when team events change.",
    ],
    background: [
      "Refresh in the background",
      player
        ? "Update trips while the app is closed. Shares trip minutes and calendar choices with Sharpen."
        : "Update the team schedule while the app is closed. Shares calendar choices with Sharpen.",
    ],
    search: [
      "Search for rinks and rules",
      nativeClient(navigator.userAgent)?.platform === "iOS"
        ? "Spotlight can show rinks, team event locations and rules."
        : "Find rinks and rulebook entries in phone search.",
    ],
  } as const;

  async function check(enabled: boolean) {
    setCheckedTrip(undefined);
    // A disabled check with no ranges forgets the chosen calendars.
    const result = await run("conflicts", {
      enabled,
      ranges: enabled && plan ? [checkRange(plan, agenda.entries)] : [],
    });
    if (!result?.ok || !save({ ...settings, check: enabled })) return;
    if (enabled && plan && result.busy) {
      const outcome = result.busy.includes(plan.id)
        ? "Calendar conflict"
        : "No conflict";
      setCheckedTrip(`${outcome} · ${planLabel(plan)}`);
    }
  }

  return (
    <div className="trip-options">
      {optionsByPage[page].map(
        (action) =>
          supports(action) && (
            <div key={action} className="trip-stack">
              <Switch
                label={prompts[action][0]}
                aria-describedby={id + action}
                checked={!!status?.[action]}
                pending={pending === action}
                disabled={blocked}
                onCheckedChange={(enabled) => void run(action, { enabled })}
              />
              {feedback(action, prompts[action][1])}
              {action === "calendar" && (
                <div className="trip-option-action">
                  <Button
                    disabled={!!pending}
                    aria-describedby={`${id}selection`}
                    onClick={filters}
                  >
                    {menu.filters}
                  </Button>
                  <small id={`${id}selection`}>
                    {choices(settings, agenda)}
                  </small>
                </div>
              )}
            </div>
          ),
      )}
      {page === "calendar" && player && supports("conflicts") && (
        <div className="trip-stack">
          <Switch
            label="Check private calendar conflicts"
            aria-describedby={`${id}conflicts`}
            checked={settings.check}
            disabled={blocked}
            pending={pending === "conflicts"}
            onCheckedChange={(enabled) => void check(enabled)}
          />
          {feedback(
            "conflicts",
            "Check busy times before you reply or find ice. Your calendar details stay on this phone.",
          )}
          {settings.check && checkedTrip && (
            <small role="status">{checkedTrip}</small>
          )}
          {settings.check && (
            <div>
              <Button
                aria-describedby={`${id}conflicts`}
                disabled={blocked}
                onClick={() => void check(true)}
              >
                Choose calendars
              </Button>
            </div>
          )}
        </div>
      )}
      {page === "device" && widget && (
        <div className="trip-stack">
          {widgets.length > 1 && (
            <SelectField
              label="Widget"
              options={widgets}
              value={widget}
              disabled={blocked}
              onValueChange={(value) => {
                setProblem("");
                selectWidget(value);
              }}
            />
          )}
          <Button
            aria-describedby={failedAction === widget ? id + widget : undefined}
            disabled={blocked}
            onClick={() => void run(widget, {})}
          >
            Add widget
          </Button>
          {failedAction === widget && feedback(widget)}
        </div>
      )}
    </div>
  );
}
