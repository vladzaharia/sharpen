import { Navigation } from "lucide-react";
import { useState } from "react";
import type { Agenda, Plan } from "../../../src/mobile/model";
import {
  type Estimate,
  limits,
  minutes,
  type Preferences,
} from "../../../src/mobile/planner";
import { Button, Form, InFlight, Notice } from "../../ui";
import type { Phone } from "./context";
import { MinuteField } from "./minutes";
import type { useCommand } from "./phone";
import { previewTrip, savedDrive, withDrive } from "./plans";
import { TripSummary } from "./timeline";

export function Drive({
  plan,
  phone,
  agenda,
  blocked,
  save,
  command,
}: {
  plan: Plan;
  phone: Phone;
  agenda: Agenda;
  blocked: boolean;
  save: (settings: Preferences) => void;
  command: ReturnType<typeof useCommand>;
}) {
  const { settings } = phone;
  const { pending, run, setProblem } = command;
  const saved = savedDrive(settings, plan);
  const current = saved?.minutes ?? settings.trip.drive;
  const maps = phone.supports("drive");
  const [manual, enter] = useState(!maps);
  const [proposal, setProposal] = useState<Omit<Estimate, "id">>();
  const visible = proposal ?? saved;
  const next = proposal && withDrive(settings, plan, proposal);
  const preview = next && previewTrip(agenda, next, plan);
  const difference = preview
    ? ((preview.leave ?? preview.start) - (plan.leave ?? plan.start)) / minutes
    : 0;
  const ask = async () => {
    const result = await run("drive", { plan: plan.id });
    if (!result?.ok) {
      if (
        result &&
        ["denied", "failed", "unavailable"].includes(result.error ?? "")
      )
        setProblem(
          result.error === "denied"
            ? "Location access is off. Enter minutes or allow location in your device’s settings."
            : "Apple Maps couldn’t estimate this drive. Try again or enter the time.",
        );
      return;
    }
    if (result.driveMinutes && result.estimatedAt)
      setProposal({ minutes: result.driveMinutes, at: result.estimatedAt });
    else setProblem("No drive time came back. Try again or enter the time.");
  };
  const edit = (on: boolean) => {
    setProblem("");
    enter(on);
    setProposal(undefined);
  };
  return (
    <Form
      className="trip-stack"
      aria-label="Drive estimate"
      onSubmit={(event) => {
        event.preventDefault();
        if (blocked) return;
        if (manual)
          save(
            withDrive(settings, plan, {
              minutes: Number(new FormData(event.currentTarget).get("drive")),
            }),
          );
        else if (next) save(next);
      }}
    >
      <TripSummary plan={preview ?? plan} drive={visible?.minutes ?? current} />
      <div role="status" className="drive-comparison">
        {preview ? (
          <strong>
            {difference === 0
              ? "Same departure time"
              : `Leave ${Math.abs(difference)} min ${difference < 0 ? "earlier" : "later"}`}
          </strong>
        ) : (
          <strong>{saved ? "Set for this trip" : "Usual drive time"}</strong>
        )}
        {settings.trip.parking > 0 && (
          <span>Includes {settings.trip.parking} min to park.</span>
        )}
        {visible?.at && (
          <span>
            Apple Maps ·{" "}
            {new Intl.DateTimeFormat("en-US", {
              timeZone: plan.zone,
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
              timeZoneName: "short",
            }).format(visible.at)}
          </span>
        )}
      </div>
      {preview && (preview.leave ?? preview.start) < agenda.at && (
        <Notice tone="warning">The departure time has passed.</Notice>
      )}
      {manual && (
        <MinuteField
          label="Drive in minutes"
          name="drive"
          min={1}
          max={limits.drive}
          value={Math.max(1, current)}
          onValue={(n) =>
            setProposal(n === undefined ? undefined : { minutes: n })
          }
        />
      )}
      {manual || proposal ? (
        <div className="trip-actions">
          {maps && (
            <Button disabled={blocked} onClick={() => edit(false)}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={blocked} variant="primary">
            Use for this trip
          </Button>
        </div>
      ) : (
        <>
          <Button
            variant="primary"
            disabled={blocked}
            onClick={() => void ask()}
          >
            {pending === "drive" ? (
              <InFlight>Estimate drive from here</InFlight>
            ) : (
              <>
                <Navigation size={17} aria-hidden />
                Estimate drive from here
              </>
            )}
          </Button>
          <span className="trip-explanation">
            Apple Maps uses your current location for this drive only.
          </span>
          <Button disabled={blocked} onClick={() => edit(true)}>
            Enter minutes
          </Button>
        </>
      )}
      {saved && !proposal && (
        <Button
          variant="quiet"
          disabled={blocked}
          onClick={() => save(withDrive(settings, plan))}
        >
          Use usual drive · {settings.trip.drive} min
        </Button>
      )}
    </Form>
  );
}
