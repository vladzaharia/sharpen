import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Bell,
  CalendarCheck,
  CalendarX,
  Compass,
  Filter,
  LayoutGrid,
  ListChecks,
  QrCode,
  RefreshCw,
  Search,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Group,
  ListRow,
  Notice,
  Reveal,
  RowList,
  toast,
} from "../../../packages/ui/src";
import type { KitKind } from "../../../src/core/kit-tags";
import { moduleOn } from "../../../src/core/module-registry";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { checkRange, type Preferences } from "../../../src/mobile/planner";
import { playerPaths } from "../../routes";
import { Place } from "../../shell/place";
import { Button } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { ROW } from "../player/rows";
import { widgetChoices } from "./bridge";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { SettingRow, SWITCHES } from "./setting-row";
import { planLabel } from "./timeline";
import tripStyles from "./trip.css?url";
import { Alarms } from "./trip-alarms";
import { Choices, choiceWords } from "./trip-choices";
import { TravelTimes } from "./trip-minutes";
import { TripPane } from "./trip-night";
import styles from "./trip-settings.css?url";
import { Tags } from "./trip-tags";
import { Widgets } from "./trip-widgets";
import { stopsOf } from "./trip-words";
import { TurnOnAgain } from "./turn-on-again";

export const SETTING_PAGES = ["times", "choices", "tags", "widgets"] as const;
export type SettingPage = (typeof SETTING_PAGES)[number];

/** My minutes, and what the phone does for me. */
export function TripSettings({
  page,
  phone,
  agenda,
  snapshot,
  plan,
  options,
  now,
  command,
  blocked,
  trouble,
  open,
  choose,
  tag,
  showTag,
}: {
  page: SettingPage;
  phone: Phone;
  agenda: Agenda;
  snapshot: Snapshot;
  plan?: Plan;
  options: Plan[];
  now: number;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  trouble: ReactNode;
  /** Another page of the trip; none is the trip itself. */
  open: (page?: SettingPage) => void;
  choose: (id: string) => void;
  /** Which tag the address names, so going back returns to the last one. */
  tag: KitKind;
  showTag: (kind: KitKind) => void;
}) {
  const scope = useWorkspace();
  const { status, supports, settings } = phone;
  const { pending, run, setProblem } = command;
  const [clash, setClash] = useState<boolean>();
  const [unsaved, setUnsaved] = useState(false);
  const failure = unsaved ? "Couldn’t save on this device." : undefined;
  const save = (value: Preferences, words?: string) => {
    const ok = phone.save(value);
    setUnsaved(!ok);
    if (ok) setProblem("");
    if (ok && words) toast(words, "neutral");
    return ok;
  };
  const check = async (enabled: boolean) => {
    setClash(undefined);
    // Turning it off without ranges forgets the chosen calendars.
    const result = await run("conflicts", {
      enabled,
      ranges: enabled && plan ? [checkRange(plan, agenda.entries)] : [],
    });
    if (!result?.ok || !save({ ...settings, check: enabled })) return;
    if (enabled && plan && result.busy) setClash(result.busy.includes(plan.id));
  };
  const row = { blocked, command };
  const widgets = widgetChoices(agenda.app, supports);
  const to = (next: SettingPage) => (
    <button type="button" disabled={!!pending} onClick={() => open(next)} />
  );
  const calendar = supports("calendar");
  const conflicts = supports("conflicts");
  return (
    <Place bare id="trip-settings" title="Trip settings" paint="steel">
      <link rel="stylesheet" href={tripStyles} precedence="trip" />
      <link rel="stylesheet" href={styles} precedence="trip" />
      <div
        className="device-trip-settings"
        data-head="ground"
        data-volume="calm"
      >
        <button
          type="button"
          className="device-trip-settings__back"
          onClick={() => open()}
        >
          <ArrowLeft aria-hidden /> Trip
        </button>
        <p className="device-trip-settings__title" aria-hidden="true">
          Trip settings
        </p>
        {trouble}
        {phone.native && (
          <TurnOnAgain
            scope={agenda.scope}
            phone={phone}
            snapshot={snapshot}
            command={command}
            blocked={blocked}
          />
        )}
        <TravelTimes
          key={JSON.stringify(settings.trip)}
          settings={settings}
          agenda={agenda}
          plan={plan}
          problem={
            failure && page === "times" ? (
              <Notice tone="error">{failure}</Notice>
            ) : undefined
          }
          save={(value) => save(value, "Travel times saved.")}
        />
        <Alarms phone={phone} options={options} now={now} {...row} />
        {(supports("alerts") || supports("reminders")) && (
          <Group name="Alerts">
            <RowList label="Alerts" cells={SWITCHES}>
              {supports("alerts") && (
                <SettingRow
                  {...row}
                  action="alerts"
                  sign={<Bell aria-hidden />}
                  name="Trip alerts"
                  meta="Changes, replies, duties and when to leave"
                  on={!!status?.alerts}
                  change={(enabled) => void run("alerts", { enabled })}
                />
              )}
              {supports("reminders") && (
                <SettingRow
                  {...row}
                  action="reminders"
                  sign={<ListChecks aria-hidden />}
                  name="Duties in Reminders"
                  on={!!status?.reminders}
                  change={(enabled) => void run("reminders", { enabled })}
                />
              )}
            </RowList>
          </Group>
        )}
        {(calendar || conflicts) && (
          <Group name="Calendar">
            {calendar && (
              <>
                <RowList label="Calendar" cells={SWITCHES}>
                  <SettingRow
                    {...row}
                    action="calendar"
                    sign={<CalendarCheck aria-hidden />}
                    name="Keep my calendar up to date"
                    on={!!status?.calendar}
                    change={(enabled) => void run("calendar", { enabled })}
                  />
                </RowList>
                <Reveal when={!!status?.calendar}>
                  <RowList label="What goes in" cells={ROW}>
                    <ListRow
                      lead={<Filter aria-hidden />}
                      name="What goes in"
                      meta={choiceWords(settings, agenda)}
                      open={to("choices")}
                    />
                  </RowList>
                </Reveal>
              </>
            )}
            {conflicts && (
              <>
                <RowList label="Private calendar" cells={SWITCHES}>
                  <SettingRow
                    {...row}
                    action="conflicts"
                    sign={<CalendarX aria-hidden />}
                    name="Check my private calendar"
                    meta="Its details stay on this phone"
                    on={settings.check}
                    change={(enabled) => void check(enabled)}
                  />
                </RowList>
                <Reveal when={settings.check}>
                  <div
                    className="device-trip-settings__clash"
                    data-busy={clash ? "" : undefined}
                  >
                    <div role="status">
                      {clash !== undefined && plan && (
                        <>
                          <b>{clash ? "Calendar conflict" : "No conflict"}</b>
                          <small>{planLabel(plan)}</small>
                        </>
                      )}
                    </div>
                    <Button
                      aria-label="Choose calendars"
                      disabled={blocked}
                      onClick={() => void check(true)}
                    >
                      Calendars
                    </Button>
                  </div>
                </Reveal>
              </>
            )}
          </Group>
        )}
        <Group name={phone.native ? "On this phone" : "At the rink"}>
          {(supports("background") || supports("search")) && (
            <RowList label="On this phone" cells={SWITCHES}>
              {supports("background") && (
                <SettingRow
                  {...row}
                  action="background"
                  sign={<RefreshCw aria-hidden />}
                  name="Update in the background"
                  meta="Sends trip minutes and calendar choices to Sharpen"
                  on={!!status?.background}
                  change={(enabled) => void run("background", { enabled })}
                />
              )}
              {supports("search") && (
                <SettingRow
                  {...row}
                  action="search"
                  sign={<Search aria-hidden />}
                  name="Find rinks and rules in phone search"
                  on={!!status?.search}
                  change={(enabled) => void run("search", { enabled })}
                />
              )}
            </RowList>
          )}
          <RowList label="More" cells={ROW}>
            {widgets.length > 0 && (
              <ListRow
                lead={<LayoutGrid aria-hidden />}
                name="Widgets"
                open={to("widgets")}
              />
            )}
            <ListRow
              lead={<QrCode aria-hidden />}
              name="Bag and rink tags"
              open={to("tags")}
            />
            {moduleOn(scope, "stick-puck") && (
              <ListRow
                lead={<Compass aria-hidden />}
                name="Find ice"
                open={
                  <Link
                    to={playerPaths.schedule}
                    search={(current) =>
                      scopedSearch(current, scope.guild, { preference: "ice" })
                    }
                  />
                }
              />
            )}
          </RowList>
        </Group>
      </div>
      {plan && (
        <TripPane
          plan={plan}
          stops={stopsOf(plan, settings.trip.parking)}
          now={now}
          at={now}
          look={() => open()}
          phone={phone}
          agenda={agenda}
          snapshot={snapshot}
          command={command}
          blocked={blocked}
          others={[]}
          choose={choose}
        />
      )}
      {page === "choices" && (
        <Choices
          settings={settings}
          agenda={agenda}
          problem={failure}
          save={(value) =>
            save(value, "Calendar choices saved.") && open("times")
          }
          close={() => open("times")}
        />
      )}
      {page === "tags" && (
        <Tags kind={tag} show={showTag} close={() => open("times")} />
      )}
      {page === "widgets" && (
        <Widgets
          agenda={agenda}
          plan={plan}
          supports={supports}
          blocked={blocked}
          command={command}
          close={() => {
            setProblem("");
            open("times");
          }}
        />
      )}
    </Place>
  );
}
