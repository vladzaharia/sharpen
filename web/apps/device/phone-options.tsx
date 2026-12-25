import {
  Bell,
  CalendarCheck,
  Filter,
  LayoutGrid,
  ListChecks,
  RefreshCw,
  Search,
} from "lucide-react";
import { ListRow, RowList } from "../../../packages/ui/src";
import type { Agenda } from "../../../src/mobile/model";
import { calendarKinds, type Preferences } from "../../../src/mobile/planner";
import { ROW } from "../player/rows";
import { widgetChoices } from "./bridge";
import type { Phone } from "./context";
import { menu, type useCommand } from "./phone";
import { Refusal, SettingRow, SWITCHES } from "./setting-row";
import tripStyles from "./trip-settings.css?url";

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

/** What the phone does for Rally, as rows. */
export function PhoneOptions({
  page,
  phone,
  agenda,
  command,
  blocked,
  filters,
}: {
  page: "calendar" | "alerts" | "device";
  phone: Phone;
  agenda: Agenda;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  filters: () => void;
}) {
  const { status, supports, settings } = phone;
  const { run, pending, failedAction, problem } = command;
  const row = { blocked, command };
  const widgets = widgetChoices(agenda.app, supports);
  return (
    <div className="phone-rows">
      {/* The line a refusal is said in. */}
      <link rel="stylesheet" href={tripStyles} precedence="trip" />
      {page === "calendar" && supports("calendar") && (
        <>
          <RowList label={menu.calendar} cells={SWITCHES}>
            <SettingRow
              {...row}
              action="calendar"
              sign={<CalendarCheck aria-hidden />}
              name="Keep my calendar up to date"
              on={!!status?.calendar}
              change={(enabled) => void run("calendar", { enabled })}
            />
          </RowList>
          <RowList label={menu.filters} cells={ROW}>
            <ListRow
              lead={<Filter aria-hidden />}
              name={menu.filters}
              meta={choices(settings, agenda)}
              open={
                <button type="button" disabled={!!pending} onClick={filters} />
              }
            />
          </RowList>
        </>
      )}
      {page === "alerts" && (
        <RowList label={menu.alerts} cells={SWITCHES}>
          {supports("alerts") && (
            <SettingRow
              {...row}
              action="alerts"
              sign={<Bell aria-hidden />}
              name="Schedule alerts"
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
      )}
      {page === "device" && (
        <>
          <RowList label={menu.device} cells={SWITCHES}>
            {supports("background") && (
              <SettingRow
                {...row}
                action="background"
                sign={<RefreshCw aria-hidden />}
                name="Update in the background"
                meta="Sends calendar choices to Sharpen"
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
          {widgets.length > 0 && (
            <RowList label="Widgets" cells={ROW}>
              {widgets.map(({ value, label }) => (
                <ListRow
                  key={value}
                  lead={<LayoutGrid aria-hidden />}
                  name="Add widget"
                  meta={
                    failedAction === value && problem ? (
                      <Refusal>{problem}</Refusal>
                    ) : widgets.length > 1 ? (
                      label
                    ) : undefined
                  }
                  open={
                    <button
                      type="button"
                      aria-label={`Add widget · ${label}`}
                      disabled={blocked}
                      onClick={() => void run(value, {})}
                    />
                  }
                />
              ))}
            </RowList>
          )}
        </>
      )}
    </div>
  );
}
