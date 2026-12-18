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
import { lazy, Suspense, useState } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { APP_NAMES } from "../../../src/core/app-names";
import { moduleOn } from "../../../src/core/module-registry";
import { nativeClient } from "../../../src/core/native-client";
import type { DeviceApp } from "../../../src/mobile/model";
import { embedded } from "../../client";
import { Failure, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import { AppTools } from "../shell";
import { type Phone, usePhone } from "./context";
import styles from "./device.css?url";
import { menu, type PreferencePage, PreferenceSheet } from "./phone";
import { canEstimate, firstTrip, upcoming } from "./plans";
import { nextTime } from "./timeline";

const MySignInMethods = lazy(() =>
  import("../../my-sign-in").then((module) => ({
    default: module.MySignInMethods,
  })),
);

export function AppPreferences({ app }: { app: DeviceApp }) {
  const phone = usePhone();
  return (
    <div className="app-preferences">
      <link rel="stylesheet" href={styles} precedence="trip" />
      {phone && <PlanPreferences phone={phone} player={app === "player"} />}
      <AppTools />
      {!embedded &&
        nativeClient(navigator.userAgent)?.product === APP_NAMES[app] && (
          <Suspense fallback={null}>
            <MySignInMethods />
          </Suspense>
        )}
    </div>
  );
}

function PlanPreferences({ phone, player }: { phone: Phone; player: boolean }) {
  const [page, open] = useState<PreferencePage>();
  const workspace = useWorkspace();
  const kit = player && moduleOn(workspace, "team");
  const { supports, native, settings, status, snapshot } = phone;
  const { drive, returning } = settings.trip;
  const options =
    snapshot && !phone.failed ? upcoming(snapshot, supports("gameDay")) : [];
  const next = firstTrip(options);
  const destination =
    snapshot &&
    supports("drive") &&
    firstTrip(options.filter((p) => canEstimate(p, snapshot.at)));
  const row = (key: PreferencePage, Icon: LucideIcon, summary: string) => (
    <ListRow
      name={menu[key]}
      lead={<Icon size={21} aria-hidden />}
      meta={summary}
      open={
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            if (key !== "kit" && key !== "times") phone.refresh();
            open(key);
          }}
        />
      }
    />
  );
  const calendar = supports("calendar") || (player && supports("conflicts"));
  const notifications = supports("alerts") || supports("reminders");
  const device =
    supports("widget") || supports("search") || supports("background");
  return (
    <>
      {phone.unavailable ? (
        <p className="trip-explanation">{phone.unavailable}</p>
      ) : (
        <>
          <section className="trip-stack">
            <h2>Trips</h2>
            <RowList
              className="preference-links"
              label="Trips"
              cells={{ lead: true }}
            >
              {row(
                "trips",
                CalendarClock,
                next && snapshot
                  ? nextTime(next, snapshot.at)
                  : "Departure, arrival and return times",
              )}
              {destination && row("drive", Navigation, destination.place)}
              {row(
                "times",
                Timer,
                `${drive} min to the rink · ${returning} min home`,
              )}
              {player &&
                moduleOn(workspace, "stick-puck") &&
                row("ice", Search, "Sessions that fit your free time")}
            </RowList>
          </section>
          {native && (calendar || notifications || device || kit) && (
            <section className="trip-stack">
              <h2>On this device</h2>
              <RowList
                className="preference-links"
                label="On this device"
                cells={{ lead: true }}
              >
                {calendar &&
                  row(
                    "calendar",
                    CalendarSync,
                    [
                      status?.calendar && "Sync on",
                      settings.check &&
                        supports("conflicts") &&
                        "Checking conflicts",
                    ]
                      .filter(Boolean)
                      .join(" · ") ||
                      (player && supports("conflicts")
                        ? "Choose events and check for conflicts"
                        : "Choose which events to add"),
                  )}
                {notifications &&
                  row(
                    "alerts",
                    Bell,
                    [
                      status?.alerts && "Trip alerts",
                      status?.reminders && "Duty reminders",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Schedule changes and reminders",
                  )}
                {device &&
                  row(
                    "device",
                    Smartphone,
                    [
                      supports("widget") && "Widgets",
                      supports("search") && "Search",
                      supports("background") && "Background refresh",
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  )}
                {kit && row("kit", QrCode, "QR codes and NFC links")}
              </RowList>
            </section>
          )}
          {native &&
            !page &&
            (phone.loading ? (
              <Pending />
            ) : phone.failed || (phone.status && !phone.status.ok) ? (
              <Failure
                error={new Error("Couldn’t refresh trips.")}
                retry={phone.refresh}
              />
            ) : null)}
        </>
      )}
      {page && (
        <PreferenceSheet
          page={page}
          phone={phone}
          close={() => open(undefined)}
        />
      )}
    </>
  );
}
