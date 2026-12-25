import { Fragment, useState } from "react";
import type { Agenda, Plan } from "../../../src/mobile/model";
import {
  calendarKinds,
  type PersonalKind,
  type Preferences,
  planned,
} from "../../../src/mobile/planner";
import { Button, Checkbox, Fieldset, Form, Switch } from "../../ui";
import { previewTrip } from "./plans";
import { clock, dateLabel, TripSummary } from "./timeline";
import { UsualTimes } from "./trip-minutes";
import styles from "./trip-settings.css?url";

const kindNames: Record<PersonalKind, string> = {
  game: "Games",
  practice: "Practices",
  event: "Team events",
  ice: "Public ice",
  sharpening: "Sharpening",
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
      <link rel="stylesheet" href={styles} precedence="trip" />
      {preview && (
        <div className="trip-stack" aria-live="polite" aria-atomic="true">
          <strong>{preview.title}</strong>
          <TripSummary plan={preview} />
        </div>
      )}
      <UsualTimes draft={draft} update={update} />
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
