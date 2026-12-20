import { Fragment, useState } from "react";
import { Accordion, Disclosure } from "../../../packages/ui/src";
import type { Agenda, Plan } from "../../../src/mobile/model";
import {
  calendarKinds,
  limits,
  type PersonalKind,
  type Preferences,
  planned,
  type Trip,
} from "../../../src/mobile/planner";
import { Button, Checkbox, Fieldset, Form, Switch } from "../../ui";
import { MinuteField } from "./minutes";
import { previewTrip, savedDrive } from "./plans";
import { clock, dateLabel, TripSummary } from "./timeline";

const kindNames: Record<PersonalKind, string> = {
  game: "Games",
  practice: "Practices",
  event: "Team events",
  ice: "Public ice",
  sharpening: "Sharpening",
};
const allowances: Record<keyof Trip, string> = {
  drive: "Drive to rink",
  parking: "Parking each way",
  before: "Dressed before start",
  skater: "Change as skater",
  goalie: "Change as goalie",
  returning: "Drive home",
  pack: "Pack my bag",
  breakfast: "Wake before packing",
};
type Edit = { settings: Preferences; save: (value: Preferences) => void };

export function TravelForm({
  settings,
  save,
  formId,
  agenda,
  plan,
}: Edit & { formId: string; agenda?: Agenda; plan?: Plan }) {
  const [draft, update] = useState(settings.trip);
  const preview =
    agenda && plan?.arrive !== undefined
      ? previewTrip(agenda, { ...settings, trip: draft }, plan)
      : undefined;
  const drive = preview && savedDrive(settings, preview);
  const groups = [
    [
      "Driving",
      ["drive", "returning", "parking"],
      draft.drive === draft.returning
        ? `${draft.drive} min each way`
        : `${draft.drive} min there · ${draft.returning} back`,
    ],
    [
      "At the rink",
      ["skater", "goalie", "before"],
      `${draft.skater} min skater · ${draft.goalie} goalie`,
    ],
    ["At home", ["pack", "breakfast"], `${draft.pack} min to pack`],
  ] as const;
  return (
    <Form
      className="trip-stack"
      id={formId}
      aria-label="Travel times"
      onSubmit={(event) => {
        event.preventDefault();
        save({ ...settings, trip: draft });
      }}
    >
      {preview && (
        <div className="trip-stack" aria-live="polite" aria-atomic="true">
          <strong>{preview.title}</strong>
          <TripSummary plan={preview} />
        </div>
      )}
      <p className="trip-explanation">
        Set your usual times in minutes.{" "}
        {drive
          ? `This trip uses a separate ${drive.minutes} min drive.`
          : "A drive estimate only changes one trip."}
      </p>
      <Accordion label="Travel times" className="trip-editor">
        {groups.map(([label, names, summary], index) => (
          <Disclosure
            key={label}
            open={index === 0}
            summary={
              <>
                <strong>{label}</strong>
                <span>{summary}</span>
              </>
            }
          >
            <div className="trip-stack">
              {names.map((name) => (
                <MinuteField
                  key={name}
                  label={allowances[name]}
                  name={name}
                  max={limits[name]}
                  value={settings.trip[name]}
                  onValue={(n) => {
                    if (n !== undefined)
                      update((prev) => ({ ...prev, [name]: n }));
                  }}
                />
              ))}
            </div>
          </Disclosure>
        ))}
      </Accordion>
    </Form>
  );
}

function BusyPreview({
  agenda,
  settings,
}: {
  agenda: Agenda;
  settings: Preferences;
}) {
  const [all, expand] = useState(false);
  const intervals = planned(agenda, settings).plans.filter(
    (p) => p.kind === "busy" && p.end > agenda.at,
  );
  if (!intervals.length) return <span>No upcoming busy blocks.</span>;
  return (
    <div className="trip-stack">
      <dl className="trip-timeline" aria-label="Busy blocks">
        {(all ? intervals : intervals.slice(0, 2)).map((p) => (
          <Fragment key={p.id}>
            <dt>{dateLabel(p)}</dt>
            <dd>
              <time dateTime={new Date(p.start).toISOString()}>
                {clock(p, p.start)}
              </time>{" "}
              –{" "}
              <time dateTime={new Date(p.end).toISOString()}>
                {clock(p, p.end)}
              </time>
            </dd>
          </Fragment>
        ))}
      </dl>
      {intervals.length > 2 && (
        <Button
          variant="quiet"
          aria-expanded={all}
          onClick={() => expand(!all)}
        >
          {all ? "Show fewer" : `Show all ${intervals.length} busy blocks`}
        </Button>
      )}
    </div>
  );
}

export function Filters({
  settings,
  agenda,
  save,
  formId,
}: Edit & { agenda: Agenda; formId: string }) {
  const [prefs, change] = useState(settings);
  const { teamIds, kinds } = prefs;
  const all = agenda.teams.map((t) => t.id);
  const selected = all.filter((id) => teamIds === null || teamIds.includes(id));
  return (
    <Form
      className="trip-stack trip-filters"
      id={formId}
      aria-label="Calendar choices"
      onSubmit={(event) => {
        event.preventDefault();
        save(prefs);
      }}
    >
      {agenda.teams.length > 0 && (
        <Fieldset label="Teams">
          <Checkbox
            checked={selected.length === all.length}
            indeterminate={selected.length > 0 && selected.length < all.length}
            label="All teams"
            onCheckedChange={(on) =>
              change({ ...prefs, teamIds: on ? null : [] })
            }
          />
          {agenda.teams.map(({ id, name }) => (
            <Checkbox
              key={id}
              label={name}
              checked={teamIds === null || teamIds.includes(id)}
              onCheckedChange={(on) => {
                const next = on
                  ? [...selected, id]
                  : selected.filter((key) => key !== id);
                change({
                  ...prefs,
                  teamIds: next.length === all.length ? null : next,
                });
              }}
            />
          ))}
        </Fieldset>
      )}
      <Fieldset label="Include">
        {calendarKinds(agenda.app).map((kind) => (
          <Checkbox
            key={kind}
            label={kindNames[kind]}
            checked={kinds.includes(kind)}
            onCheckedChange={(on) =>
              change({
                ...prefs,
                kinds: on ? [...kinds, kind] : kinds.filter((k) => k !== kind),
              })
            }
          />
        ))}
      </Fieldset>
      {agenda.app === "player" && (
        <>
          <Switch
            label="Confirmed plans only"
            checked={prefs.confirmedOnly}
            onCheckedChange={(confirmedOnly) =>
              change({ ...prefs, confirmedOnly })
            }
          />
          <Switch
            label="Block travel and changing as busy"
            checked={prefs.protect}
            onCheckedChange={(protect) => change({ ...prefs, protect })}
          />
          {prefs.protect && <BusyPreview agenda={agenda} settings={prefs} />}
        </>
      )}
    </Form>
  );
}
