import { Link } from "@tanstack/react-router";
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
import { lazy, type ReactNode, Suspense } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { moduleOn } from "../../../src/core/module-registry";
import { embedded } from "../../client";
import { playerPaths } from "../../routes";
import { Failure, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import { AccountSettings } from "../shell";
import { widgetChoices } from "./bridge";
import { type Phone, usePhone } from "./context";
import styles from "./device.css?url";
import { menu, type PreferencePage, PreferenceSheet } from "./phone";
import { canEstimate, firstTrip, upcoming } from "./plans";
import { Beside, isPlace, usePreference } from "./preference";
import { nextTime } from "./timeline";

const MySignInMethods = lazy(() =>
  import("../home/sign-in").then((module) => ({
    default: module.MySignInMethods,
  })),
);

export function AppPreferences(
  props:
    | { app: "player"; children?: ReactNode }
    | { app: "gameday"; canPlanTrips: boolean; children?: ReactNode },
) {
  const phone = usePhone();
  const player = props.app === "player";
  return (
    <div className="app-preferences">
      <link rel="stylesheet" href={styles} precedence="trip" />
      {phone && (player || (props.canPlanTrips && phone.native)) && (
        <PlanPreferences phone={phone} player={player} />
      )}
      {props.children}
      <AccountSettings app={props.app} />
      {!embedded && (
        <Suspense fallback={null}>
          <MySignInMethods />
        </Suspense>
      )}
    </div>
  );
}

/** Stride's open beside a page, Rally's stand on one. */
export function PlanPreferences(props: { phone: Phone; player: boolean }) {
  return (
    <Beside value={props.player}>
      <Parts {...props} />
    </Beside>
  );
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
  type Row = [PreferencePage, LucideIcon, string?];
  const row = ([key, Icon, summary]: Row) => (
    <ListRow
      key={key}
      name={menu[key]}
      lead={<Icon size={21} aria-hidden />}
      meta={summary}
      open={
        isPlace(key) ? (
          // A place of its own, not a part of the settings.
          <Link
            to={playerPaths.schedule}
            search={{ guild: workspace.guild, preference: key }}
            onClick={phone.refresh}
          />
        ) : (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              if (key !== "kit" && key !== "times") phone.refresh();
              detail.open(key);
            }}
          />
        )
      }
    />
  );
  const summary = (...items: (string | false)[]) =>
    items.filter(Boolean).join(" · ");
  const calendar = summary(
    supports("calendar") && (status?.calendar ? "Sync on" : "Sync off"),
    player &&
      supports("conflicts") &&
      (settings.check ? "Conflict checks on" : "Conflict checks off"),
  );
  const notifications = summary(
    supports("alerts") &&
      `${player ? "Trip" : "Schedule"} alerts ${status?.alerts ? "on" : "off"}`,
    supports("reminders") &&
      (status?.reminders ? "Duty reminders on" : "Duty reminders off"),
  );
  const device = summary(
    widgetChoices(player ? "player" : "gameday", supports).length > 0 &&
      "Widgets",
    supports("search") && (status?.search ? "Search on" : "Search off"),
    supports("background") &&
      (status?.background ? "Background refresh on" : "Background refresh off"),
  );
  const trips: Row[] = [];
  if (player) {
    trips.push([
      "trips",
      CalendarClock,
      next && snapshot
        ? nextTime(next, snapshot.at)
        : snapshot && !phone.failed
          ? "No upcoming plans"
          : "Departure and return times",
    ]);
    if (destination) trips.push(["drive", Navigation, destination.place]);
    trips.push([
      "times",
      Timer,
      drive === returning
        ? `${drive} min each way`
        : `${drive} min to the rink · ${returning} min home`,
    ]);
    if (moduleOn(workspace, "stick-puck"))
      trips.push(["ice", Search, "Sessions that fit your free time"]);
  }
  const local: Row[] = [];
  if (native && (calendar || notifications || device || kit)) {
    if (!player)
      local.push([
        "schedule",
        CalendarClock,
        next && snapshot ? nextTime(next, snapshot.at) : undefined,
      ]);
    if (calendar) local.push(["calendar", CalendarSync, calendar]);
    if (notifications) local.push(["alerts", Bell, notifications]);
    if (device) local.push(["device", Smartphone, device]);
    if (kit) local.push(["kit", QrCode, "QR codes and NFC links"]);
  }
  // Only open a link when this role and device actually offer the row.
  const requested = detail.value?.split(".")[0];
  const page =
    !phone.unavailable &&
    [...trips, ...local].find(
      ([key]) => key === requested && !isPlace(key),
    )?.[0];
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
                {trips.map(row)}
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
                {local.map(row)}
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
