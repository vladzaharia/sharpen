import { Minus, Plus } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { WasNow } from "../../../packages/ui/src";
import { Button } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import type { Agenda, Plan } from "../../../src/mobile/model";
import {
  limits,
  type Preferences,
  type Trip,
} from "../../../src/mobile/planner";
import { feel } from "./feel";
import { previewTrip } from "./plans";
import { clock } from "./timeline";

const NAMES: [keyof Trip, string][] = [
  ["drive", "Drive to the rink"],
  ["returning", "Drive home"],
  ["parking", "Park, each way"],
  ["skater", "Change, as a skater"],
  ["goalie", "Change, as a goalie"],
  ["before", "Dressed before the start"],
  ["pack", "Pack my bag"],
  ["breakfast", "Alarm before packing"],
];

/** When to leave leads; it and the hours after it move as my usual times change. */
export function TravelTimes({
  settings,
  agenda,
  plan,
  head,
  trouble,
  problem,
  save,
}: {
  settings: Preferences;
  agenda: Agenda;
  plan?: Plan;
  /** The page's name and its way back, on the same field. */
  head: ReactNode;
  trouble?: ReactNode;
  problem?: ReactNode;
  save: (value: Preferences) => void;
}) {
  const [draft, update] = useState(settings.trip);
  const counted = plan?.arrive !== undefined ? plan : undefined;
  const preview = counted
    ? previewTrip(agenda, { ...settings, trip: draft }, counted)
    : undefined;
  const changed = NAMES.some(([name]) => draft[name] !== settings.trip[name]);
  const form = useRef<HTMLFormElement>(null);
  // Minutes out of range leave the draft alone; saving must still say so.
  const [invalid, setInvalid] = useState(false);
  const hours = (
    [
      ["Leave", "leave"],
      ["Arrive", "arrive"],
      ["Dressed", "dress"],
      ["Home", "back"],
    ] as const
  ).flatMap(([name, key]) => {
    const now = preview?.[key];
    const was = counted?.[key];
    return preview && now !== undefined
      ? [
          {
            name,
            now: clock(preview, now),
            was:
              was !== undefined && was !== now
                ? clock(preview, was)
                : undefined,
          },
        ]
      : [];
  });
  return (
    <form
      ref={form}
      aria-label="Travel times"
      onChange={(event) => setInvalid(!event.currentTarget.checkValidity())}
      onSubmit={(event) => {
        event.preventDefault();
        save({ ...settings, trip: draft });
      }}
    >
      <div
        className="device-trip-settings__lead"
        data-angled=""
        {...paintProps("accent")}
        data-dress=""
        data-alone={hours.length ? undefined : ""}
      >
        {head}
        {hours.length > 0 && (
          <dl className="device-trip-settings__hours" aria-live="polite">
            {hours.map(({ name, was, now }) => (
              <div key={name} data-new={was ? "" : undefined}>
                <dt>{name}</dt>
                <dd>
                  <WasNow was={was} now={now} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {trouble}
      <h2 className="device-trip-settings__head">Travel times</h2>
      <UsualTimes draft={draft} update={update} />
      {problem}
      <Button
        type="submit"
        variant="primary"
        size="big"
        disabled={!changed && !invalid}
      >
        Save
      </Button>
    </form>
  );
}

/** The eight usual times, one stepper each. */
export function UsualTimes({
  draft,
  update,
}: {
  draft: Trip;
  update: (change: (was: Trip) => Trip) => void;
}) {
  return (
    <div className="device-trip-settings__times">
      {NAMES.map(([name, label]) => (
        <Minutes
          key={name}
          name={name}
          label={label}
          value={draft[name]}
          max={limits[name]}
          change={(n) => update((was) => ({ ...was, [name]: n }))}
        />
      ))}
    </div>
  );
}

/** Five minutes a press. A typed 17 stays 17. */
function Minutes({
  name,
  label,
  value,
  max,
  change,
}: {
  name: string;
  label: string;
  value: number;
  max: number;
  change: (value: number) => void;
}) {
  const [raw, setRaw] = useState<string>();
  const step = (by: number) => {
    const next = Math.min(max, Math.max(0, value + by));
    const less = by < 0;
    return (
      <button
        type="button"
        aria-label={`${less ? "Decrease" : "Increase"} ${label} by ${Math.abs(next - value) || 5} min`}
        disabled={next === value}
        onClick={() => {
          feel("tick");
          setRaw(undefined);
          change(next);
        }}
      >
        {less ? <Minus aria-hidden /> : <Plus aria-hidden />}
      </button>
    );
  };
  return (
    <fieldset className="device-trip-settings__minutes">
      <legend className="sr-only">{label}</legend>
      <span aria-hidden="true">{label}</span>
      {step(-5)}
      <label>
        <input
          name={name}
          type="number"
          inputMode="numeric"
          aria-label={label}
          required
          min={0}
          max={max}
          step={1}
          value={raw ?? value}
          onChange={({ target }) => {
            setRaw(target.value);
            const n = target.valueAsNumber;
            if (Number.isInteger(n) && n >= 0 && n <= max) change(n);
          }}
          onBlur={({ target }) => target.validity.valid && setRaw(undefined)}
        />
        <span aria-hidden="true">min</span>
      </label>
      {step(5)}
    </fieldset>
  );
}
