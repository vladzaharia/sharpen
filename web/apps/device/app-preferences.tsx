import { Link, useNavigate } from "@tanstack/react-router";
import {
  Bell,
  CalendarClock,
  CalendarSync,
  type LucideIcon,
  Smartphone,
} from "lucide-react";
import { type ComponentProps, useEffect } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { dayLabel } from "../../../src/core/game-clock";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../routes";
import { Failure, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import {
  SettingsGroup,
  SettingsList,
  SettingsRow,
} from "../player/settings-panel";
import { widgetChoices } from "./bridge";
import type { Phone } from "./context";
import { menu, type PreferencePage, PreferenceSheet } from "./phone";
import { canEstimate, firstTrip, upcoming } from "./plans";
import { Beside, usePreference } from "./preference";
import { nextTime } from "./timeline";

/** Stride's old settings parts, and where an address that still names one leads. */
const MOVED: Record<string, string> = {
  times: "trips.times",
  drive: "trips.drive",
  calendar: "trips.times",
  "calendar.filters": "trips.choices",
  filters: "trips.choices",
  alerts: "trips.times",
  device: "trips.times",
  kit: "trips.tags",
  "kit.rink": "trips.tags.rink",
};

/** They open beside the page the person is on. */
export function PlanPreferences(props: { phone: Phone; player: boolean }) {
  return (
    <Beside value>
      <Parts {...props} />
    </Beside>
  );
}

/** An address of a removed part goes on to where it is now, once. */
function Moved({ guild, preference }: { guild: string; preference: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({
      to: playerPaths.schedule,
      search: { guild, preference },
      replace: true,
    });
  }, [navigate, guild, preference]);
  return null;
}

function Parts({ phone, player }: { phone: Phone; player: boolean }) {
  const detail = usePreference();
  const workspace = useWorkspace();
  const kit = player && moduleOn(workspace, "team");
  const { supports, native, settings, status, snapshot } = phone;
  const { drive, returning } = settings.trip;
  const options =
    snapshot && !phone.failed ? upcoming(snapshot, supports("gameDay")) : [];
  const next = firstTrip(options);
  const lost = phone.failed || (!phone.loading && !snapshot);
  const destination =
    player &&
    snapshot &&
    supports("drive") &&
    firstTrip(options.filter((p) => canEstimate(p, snapshot.at)));
  const summary = (...items: (string | false)[]) =>
    items.filter(Boolean).join(" · ");
  const calendar = summary(
    supports("calendar") && (status?.calendar ? "Sync on" : "Sync off"),
  );
  const notifications = summary(
    supports("alerts") && `Schedule alerts ${status?.alerts ? "on" : "off"}`,
    supports("reminders") &&
      (status?.reminders ? "Duty reminders on" : "Duty reminders off"),
  );
  const device = summary(
    widgetChoices("gameday", supports).length > 0 && "Widgets",
    supports("search") && (status?.search ? "Search on" : "Search off"),
    supports("background") &&
      (status?.background ? "Background refresh on" : "Background refresh off"),
  );
  // Stride's rows are places of the Trip page, which holds its settings.
  const place = (
    name: string,
    sign: ComponentProps<typeof SettingsRow>["sign"],
    preference: string,
    meta?: string,
    trip?: string,
  ) => (
    <SettingsRow
      key={preference}
      name={name}
      sign={sign}
      value={meta}
      open={
        <Link
          to={playerPaths.schedule}
          search={{ guild: workspace.guild, preference, trip }}
          onClick={phone.refresh}
        />
      }
    />
  );
  const trips = player
    ? [
        place(
          menu.trips,
          "trips",
          "trips",
          next && snapshot
            ? dayLabel(
                (next.leave ?? next.start) / 1000,
                snapshot.at / 1000,
                next.zone,
              )
            : snapshot && !phone.failed
              ? "No upcoming plans"
              : undefined,
        ),
        destination &&
          place(
            menu.drive,
            "rinks",
            "trips.drive",
            destination.place,
            destination.id,
          ),
        place(
          "Trip settings",
          "settings",
          "trips.times",
          drive === returning
            ? `${drive} min each way`
            : `${drive} min to the rink · ${returning} min home`,
        ),
        native && kit && place(menu.kit, "labels", "trips.tags"),
        moduleOn(workspace, "stick-puck") && place(menu.ice, "openIce", "ice"),
      ].filter((row) => !!row)
    : [];
  type Row = [PreferencePage, LucideIcon, string?];
  const local: Row[] = [];
  if (!player && native && (calendar || notifications || device)) {
    local.push([
      "schedule",
      CalendarClock,
      next && snapshot ? nextTime(next, snapshot.at) : undefined,
    ]);
    if (calendar) local.push(["calendar", CalendarSync, calendar]);
    if (notifications) local.push(["alerts", Bell, notifications]);
    if (device) local.push(["device", Smartphone, device]);
  }
  // Only open a link when this role and device actually offer the row.
  const requested = detail.value?.split(".")[0];
  const page = !phone.unavailable && local.find(([k]) => k === requested)?.[0];
  const moved = player && detail.value && MOVED[detail.value];
  if (moved) return <Moved guild={workspace.guild} preference={moved} />;
  return (
    <>
      {!phone.unavailable && (
        <>
          {trips.length > 0 && (
            <SettingsList>
              <SettingsGroup label="Trips">{trips}</SettingsGroup>
            </SettingsList>
          )}
          {local.length > 0 && (
            <section className="trip-stack">
              <h2>On this device</h2>
              <RowList
                className="preference-links"
                label="On this device"
                cells={{ lead: true, last: true }}
              >
                {local.map(([key, Icon, meta]) => (
                  <ListRow
                    key={key}
                    item={key}
                    name={menu[key]}
                    lead={<Icon size={21} aria-hidden />}
                    meta={meta}
                    open={
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => {
                          phone.refresh();
                          detail.open(key);
                        }}
                      />
                    }
                  />
                ))}
              </RowList>
            </section>
          )}
          {(native || lost) &&
            !page &&
            (phone.loading ? (
              <Pending />
            ) : lost || (phone.status && !phone.status.ok) ? (
              <Failure
                error={
                  player
                    ? "Couldn’t refresh your plans"
                    : "Couldn’t refresh the schedule"
                }
                retry={phone.refresh}
              />
            ) : null)}
        </>
      )}
      {page && (
        <PreferenceSheet page={page} phone={phone} close={detail.close} />
      )}
    </>
  );
}
