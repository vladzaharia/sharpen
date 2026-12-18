import { Fragment, useState } from "react";
import type { Agenda } from "../../../src/mobile/model";
import {
  limits,
  type PersonalKind,
  type Preferences,
  personalKinds,
  planned,
  type Trip,
} from "../../../src/mobile/planner";
import { Button, Checkbox, Field, Fieldset, Form, Switch } from "../../ui";
import { clock, dateLabel } from "./timeline";

const kindNames: Record<PersonalKind, string> = {
  game: "Games",
  practice: "Practices",
  event: "Team events",
  ice: "Public ice",
  sharpening: "Sharpening",
};
const allowances: Record<keyof Trip, string> = {
  drive: "Drive to rink",
  parking: "Parking",
  before: "Dressed before start",
  skater: "Change as skater",
  goalie: "Change as goalie",
  returning: "Drive home",
  pack: "Pack",
  breakfast: "Wake before packing",
};
type Edit = { settings: Preferences; save: (value: Preferences) => void };

const groups = [
  ["Driving", ["drive", "returning", "parking"]],
  ["At the rink", ["skater", "goalie", "before"]],
  ["Before leaving", ["breakfast", "pack"]],
] as const;

export function TravelForm({
  settings,
  save,
  pending,
}: Edit & { pending: boolean }) {
  const fields = Object.keys(allowances) as (keyof Trip)[];
  return (
    <Form
      className="trip-stack"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const trip = { ...settings.trip };
        for (const name of fields) trip[name] = Number(data.get(name));
        save({ ...settings, trip });
      }}
    >
      <p className="trip-explanation">
        These times apply to every trip unless you use a drive estimate.
      </p>
      {groups.map(([label, names]) => (
        <Fieldset key={label} label={label}>
          <div className="trip-fields">
            {names.map((name) => (
              <Field key={name} label={allowances[name]} suffix="min">
                <input
                  type="number"
                  required
                  min={0}
                  max={limits[name]}
                  step={1}
                  inputMode="numeric"
                  name={name}
                  defaultValue={settings.trip[name]}
                />
              </Field>
            ))}
          </div>
        </Fieldset>
      ))}
      <Button type="submit" variant="primary" disabled={pending}>
        Save times
      </Button>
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

export function Filters({ settings, agenda, save }: Edit & { agenda: Agenda }) {
  const [prefs, change] = useState(settings);
  const { teamIds, kinds } = prefs;
  const all = agenda.teams.map((t) => t.id);
  return (
    <div className="trip-stack">
      {agenda.teams.length > 0 && (
        <Fieldset label="Teams">
          <Checkbox
            checked={teamIds === null}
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
                  ? [...(teamIds ?? []), id]
                  : (teamIds ?? all).filter((key) => key !== id);
                change({ ...prefs, teamIds: next });
              }}
            />
          ))}
        </Fieldset>
      )}
      <Fieldset label="Include">
        {personalKinds.map((kind) => (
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
      <Button variant="primary" onClick={() => save(prefs)}>
        Save calendar choices
      </Button>
    </div>
  );
}
