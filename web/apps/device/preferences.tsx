import { useState } from "react";
import type { Agenda } from "../../../src/mobile/model";
import {
  limits,
  type PersonalKind,
  type Preferences,
  personalKinds,
  type Trip,
} from "../../../src/mobile/planner";
import { Button, Checkbox, Field, Fieldset, Form, Switch } from "../../ui";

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

export function TravelForm({ settings, save }: Edit) {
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
      <div className="trip-fields">
        {fields.map((name) => (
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
      <Button type="submit" variant="primary">
        Save times
      </Button>
    </Form>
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
        </>
      )}
      <Button variant="primary" onClick={() => save(prefs)}>
        Save calendar choices
      </Button>
    </div>
  );
}
