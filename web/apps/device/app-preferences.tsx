import { Link, useNavigate } from "@tanstack/react-router";
import {
  Bell,
  CalendarClock,
  CalendarSync,
  type LucideIcon,
  Navigation,
  QrCode,
  Search,
  Smartphone,
  Timer,
} from "lucide-react";
import { useEffect } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../routes";
import { Failure, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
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
    Icon: LucideIcon,
    preference: string,
    meta?: string,
    trip?: string,
  ) => (
    <ListRow
      key={preference}
      item={preference}
      name={name}
      lead={<Icon size={21} aria-hidden />}
      meta={meta}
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
          CalendarClock,
          "trips",
          next && snapshot
            ? nextTime(next, snapshot.at)
            : snapshot && !phone.failed
              ? "No upcoming plans"
              : "Departure and return times",
        ),
        destination &&
          place(
            menu.drive,
            Navigation,
            "trips.drive",
            destination.place,
            destination.id,
          ),
        place(
          "Trip settings",
          Timer,
          "trips.times",
          drive === returning
            ? `${drive} min each way`
            : `${drive} min to the rink · ${returning} min home`,
        ),
        native &&
          kit &&
          place(menu.kit, QrCode, "trips.tags", "QR codes and NFC links"),
        moduleOn(workspace, "stick-puck") &&
          place(menu.ice, Search, "ice", "Sessions that fit your free time"),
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
            <section className="trip-stack trip-settings">
              <h2>Trips</h2>
              <RowList
                className="preference-links"
                label="Trips"
                cells={{ lead: true, last: true }}
              >
                {trips}
              </RowList>
            </section>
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
          {native &&
            !page &&
            (phone.loading ? (
              <Pending />
            ) : phone.failed || (phone.status && !phone.status.ok) ? (
              <Failure
                error={
                  new Error(
                    player
                      ? "Couldn’t refresh trips."
                      : "Couldn’t refresh schedule.",
                  )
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
