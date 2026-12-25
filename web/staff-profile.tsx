import { ArrowRight } from "lucide-react";
import { HOLLOW_CHANGE_PASSES, passes, passesPerBlade } from "../src/copy";
import type { Profile } from "../src/profiles";
import { reservationArrival } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { CalendarTime } from "./apps/calendar/row";
import type { ProfileContext } from "./client";
import { Button, HollowValue, StatusBadge, when } from "./ui";

function reservationStatus(r: Profile["reservations"][number]) {
  if (r.outcome === "not-sharpened") return "not-sharpened" as const;
  if (r.completed_at) return "sharpened" as const;
  if (r.cancelled) return "cancelled" as const;
  return undefined;
}

export function Reservations({
  data,
  memberApp,
  onCancel,
  titled = true,
}: {
  data: ProfileContext;
  memberApp: boolean;
  /** Off where the panel around the list already names it. */
  titled?: boolean;
  /** Offered on a reservation that has not happened yet. */
  onCancel?: (row: ProfileContext["profile"]["reservations"][number]) => void;
}) {
  const { profile, hollows, timeZone } = data;
  return (
    <section className="staff-section">
      {titled && <h2>Reservations</h2>}
      {!profile.reservations.length ? (
        <p className="muted">No reservations.</p>
      ) : (
        <ul className="staff-records" aria-label="Reservations">
          {profile.reservations.map((r) => {
            const status = reservationStatus(r);
            return (
              <li key={`${r.session_id}:${r.slot}`}>
                <div className="staff-record-about">
                  <b>{r.description}</b>
                  <span>
                    {memberApp ? (
                      <CalendarTime
                        startsAt={reservationArrival(r.session_starts_at, r)}
                        timeZone={timeZone ?? DEFAULT_TIMEZONE}
                        showDate
                      />
                    ) : (
                      when(r.starts_at, timeZone)
                    )}
                    {!memberApp && " · "}
                    <span>Slot {r.slot + 1}</span>
                  </span>
                  {r.hollow_change ? (
                    <span>{passesPerBlade(HOLLOW_CHANGE_PASSES)}</span>
                  ) : null}
                </div>
                <div className="staff-record-outcome">
                  <span className="staff-transition">
                    <HollowValue id={r.hollow_id} catalog={hollows} />
                    {r.actual_hollow_id &&
                      r.actual_hollow_id !== r.hollow_id && (
                        <>
                          <ArrowRight size={16} aria-hidden />
                          <span className="sr-only">Changed to</span>
                          <HollowValue
                            id={r.actual_hollow_id}
                            catalog={hollows}
                          />
                        </>
                      )}
                  </span>
                  {status && <StatusBadge status={status} />}
                  {onCancel &&
                    !r.cancelled &&
                    !r.completed_at &&
                    !r.outcome &&
                    r.starts_at * 1000 > Date.now() && (
                      <Button onClick={() => onCancel(r)}>Cancel</Button>
                    )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function History({ data }: { data: ProfileContext }) {
  const { profile, hollows, timeZone } = data;
  return (
    <section className="staff-section">
      <h2>Sharpening history</h2>
      {profile.used_hollows.length > 0 && (
        <ul className="staff-uses" aria-label="Hollows used">
          {profile.used_hollows.map((use) => (
            <li key={use.hollow_id}>
              <HollowValue id={use.hollow_id} catalog={hollows} />{" "}
              <span className="muted">{use.completed}×</span>
            </li>
          ))}
        </ul>
      )}
      {!profile.history.length ? (
        <p className="muted">No sharpenings.</p>
      ) : (
        <ul className="staff-records" aria-label="Sharpening history">
          {profile.history.map((event) => (
            <li key={event.id}>
              <div className="staff-record-about">
                <b>{event.description}</b>
                <span>{when(event.created_at / 1000, timeZone)}</span>
              </div>
              <div className="staff-record-outcome">
                <HollowValue id={event.hollow_id} catalog={hollows} />
                {event.passes_per_blade ? (
                  <span className="muted">
                    {passes(Math.round(event.passes_per_blade))}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
