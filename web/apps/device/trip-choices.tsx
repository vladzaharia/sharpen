import { useId, useState } from "react";
import { Reveal } from "../../../packages/ui/src";
import type { Agenda } from "../../../src/mobile/model";
import {
  calendarKinds,
  type PersonalKind,
  type Preferences,
  planned,
} from "../../../src/mobile/planner";
import { Task } from "../../shell/side";
import { Button, Checkbox, Fieldset, Notice, Switch } from "../../ui";
import { clock, dateLabel } from "./timeline";

const kindNames: Record<PersonalKind, string> = {
  game: "Games",
  practice: "Practices",
  event: "Team events",
  ice: "Public ice",
  sharpening: "Sharpening",
};

/** The choices in one line: whose games, how many kinds. */
export function choiceWords(settings: Preferences, agenda: Agenda) {
  const teams = agenda.teams.filter(
    ({ id }) => settings.teamIds?.includes(id) ?? true,
  );
  const kinds = calendarKinds(agenda.app).filter((kind) =>
    settings.kinds.includes(kind),
  ).length;
  return [
    agenda.teams.length &&
      (teams.length === 1
        ? teams[0]?.name
        : teams.length === agenda.teams.length
          ? "All teams"
          : `${teams.length} teams`),
    `${kinds} ${kinds === 1 ? "kind" : "kinds"}`,
    settings.confirmedOnly && "confirmed only",
  ]
    .filter(Boolean)
    .join(", ");
}

/** What the phone's calendar gets. */
export function Choices({
  settings,
  agenda,
  problem,
  save,
  close,
}: {
  settings: Preferences;
  agenda: Agenda;
  problem?: string;
  save: (value: Preferences) => void;
  close: () => void;
}) {
  const [prefs, change] = useState(settings);
  const { teamIds, kinds } = prefs;
  const all = agenda.teams.map((t) => t.id);
  const selected = all.filter((id) => teamIds === null || teamIds.includes(id));
  const form = useId();
  return (
    <Task
      title="What goes in my calendar"
      onClose={close}
      footer={
        <Button type="submit" form={form} variant="primary" size="big" wide>
          Save choices
        </Button>
      }
    >
      <form
        id={form}
        className="device-trip-settings__choices"
        aria-label="Calendar choices"
        onSubmit={(event) => {
          event.preventDefault();
          save(prefs);
        }}
      >
        {problem && <Notice tone="error">{problem}</Notice>}
        {all.length > 0 && (
          <Fieldset label="Teams">
            {all.length > 1 && (
              <Checkbox
                checked={selected.length === all.length}
                indeterminate={
                  selected.length > 0 && selected.length < all.length
                }
                label="All teams"
                onCheckedChange={(on) =>
                  change({ ...prefs, teamIds: on ? null : [] })
                }
              />
            )}
            {agenda.teams.map(({ id, name }) => (
              <Checkbox
                key={id}
                label={name}
                checked={selected.includes(id)}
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
                  kinds: on
                    ? [...kinds, kind]
                    : kinds.filter((k) => k !== kind),
                })
              }
            />
          ))}
        </Fieldset>
        <Switch
          label="Only what’s confirmed"
          checked={prefs.confirmedOnly}
          onCheckedChange={(confirmedOnly) =>
            change({ ...prefs, confirmedOnly })
          }
        />
        <div>
          <Switch
            label="Block travel and changing as busy"
            checked={prefs.protect}
            onCheckedChange={(protect) => change({ ...prefs, protect })}
          />
          <Reveal when={prefs.protect}>
            <Blocks agenda={agenda} settings={prefs} />
          </Reveal>
        </div>
      </form>
    </Task>
  );
}

function Blocks({
  agenda,
  settings,
}: {
  agenda: Agenda;
  settings: Preferences;
}) {
  const [all, expand] = useState(false);
  const blocks = planned(agenda, { ...settings, protect: true }).plans.filter(
    (p) => p.kind === "busy" && p.end > agenda.at,
  );
  if (!blocks.length)
    return (
      <p className="device-trip-settings__none">No upcoming busy blocks.</p>
    );
  return (
    <>
      <dl className="device-trip-settings__blocks" aria-label="Busy blocks">
        {(all ? blocks : blocks.slice(0, 2)).map((p) => (
          <div key={p.id}>
            <dt>{dateLabel(p)}</dt>
            <dd>
              <time dateTime={new Date(p.start).toISOString()}>
                {clock(p, p.start)}
              </time>
              {" to "}
              <time dateTime={new Date(p.end).toISOString()}>
                {clock(p, p.end)}
              </time>
            </dd>
          </div>
        ))}
      </dl>
      {blocks.length > 2 && (
        <Button
          variant="quiet"
          aria-expanded={all}
          onClick={() => expand(!all)}
        >
          {all ? "Show fewer" : `Show all ${blocks.length} busy blocks`}
        </Button>
      )}
    </>
  );
}
