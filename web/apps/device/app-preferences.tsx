import { ChevronRight } from "lucide-react";
import { Suspense, useState } from "react";
import type { DeviceApp } from "../../../src/mobile/model";
import { Failure, Pending, Sheet } from "../../ui";
import { AppTools } from "../shell";
import { type Phone, usePhone } from "./context";
import styles from "./device.css?url";
import { menu, PhoneSettings, type PreferencePage } from "./phone";

export function AppPreferences({ app }: { app: DeviceApp }) {
  const phone = usePhone();
  return (
    <div className="app-preferences">
      <link rel="stylesheet" href={styles} precedence="trip" />
      {phone && <PlanPreferences phone={phone} player={app === "player"} />}
      <AppTools app={app} />
    </div>
  );
}

function PlanPreferences({ phone, player }: { phone: Phone; player: boolean }) {
  const [page, open] = useState<PreferencePage>();
  const { supports, native } = phone;
  const close = () => open(undefined);
  const row = (key: PreferencePage, summary?: string) => (
    <li>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={menu[key]}
        onClick={() => {
          if (key !== "kit" && (native || key !== "times")) phone.refresh();
          open(key);
        }}
      >
        <span>
          {menu[key]}
          {summary && <small>{summary}</small>}
        </span>
        <ChevronRight size={18} aria-hidden />
      </button>
    </li>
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
            <ul className="preference-links">
              {row("trips", "Departure, arrival and return times")}
              {row("times", "Driving, parking and getting ready")}
              {player && row("ice", "Ice times that fit your schedule")}
            </ul>
          </section>
          {native && (calendar || notifications || device || player) && (
            <section className="trip-stack">
              <h2>On this device</h2>
              <ul className="preference-links">
                {calendar &&
                  row(
                    "calendar",
                    player && supports("conflicts")
                      ? "Events and private calendar conflicts"
                      : "Choose which events to add",
                  )}
                {notifications &&
                  row("alerts", "Schedule changes and reminders")}
                {device &&
                  row(
                    "device",
                    [
                      supports("widget") && "Widgets",
                      supports("search") && "Search",
                      supports("background") && "Background refresh",
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  )}
                {player && row("kit", "QR codes and NFC links")}
              </ul>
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
        <Suspense
          fallback={
            <Sheet title={menu[page]} onClose={close}>
              <Pending />
            </Sheet>
          }
        >
          <PhoneSettings phone={phone} initial={page} close={close} />
        </Suspense>
      )}
    </>
  );
}
