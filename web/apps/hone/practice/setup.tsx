import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Field,
  Form,
  SelectField,
  Switch,
} from "../../../../packages/ui/src";
import type {
  IceSetup,
  PracticeState,
} from "../../../../src/team/coaching/practice-api";
import { ToggleGroup } from "../lesson";
import { canBuild, canSave, type Draft, label, validTime } from "./session";

function Names({
  draft,
  state,
  change,
  busy,
}: {
  draft: Draft;
  state: PracticeState;
  change: (plan: Draft) => void;
  busy: boolean;
}) {
  const {
    setup: { people, goalie },
    participants,
  } = draft;
  if (!state.roster.length) return null;
  const slots = Array.from({ length: people }, (_, index) =>
    goalie && index === 0 ? "Goalie" : `Skater ${index + 1 - Number(goalie)}`,
  );
  return (
    <div className="hp-stack">
      <div className="hp-line">
        <h2>Players</h2>
        {participants.length > 0 && (
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => change({ ...draft, participants: [] })}
          >
            Clear names
          </Button>
        )}
      </div>
      {slots.map((slot, index) => {
        const selected = participants[index];
        const choices = state.roster.filter(
          (p) => p.id === selected || !participants.includes(p.id),
        );
        // The server stores an ordered prefix. Never compact a gap into the goalie slot.
        return (
          <SelectField
            key={slot}
            label={slot}
            value={selected ?? ""}
            empty={index < participants.length - 1 ? undefined : "Unnamed"}
            disabled={busy || index > participants.length || !choices.length}
            options={choices.map((p) => ({
              value: p.id,
              label: label(p) + (p.id === state.self?.id ? " · You" : ""),
            }))}
            onValueChange={(id) => {
              const next = participants.slice();
              if (id) next[index] = id;
              else next.splice(index, 1);
              change({ ...draft, participants: next });
            }}
          />
        );
      })}
    </div>
  );
}

export function SessionSetup({
  draft,
  state,
  busy,
  dirty,
  change,
  save,
  build,
  reset,
}: {
  draft: Draft;
  state: PracticeState;
  busy: boolean;
  dirty: boolean;
  change: (draft: Draft) => void;
  save: () => void;
  build: () => void;
  reset: () => void;
}) {
  const [confirm, ask] = useState(false);
  const { setup, participants } = draft;
  const { people, goalie, minutes, small, basics } = setup;
  const replace = draft.drills.length > 0;
  const possible = canBuild(setup);
  const patch = (next: Partial<IceSetup>) =>
    change({
      ...draft,
      setup: { ...setup, ...next },
      participants: participants.slice(0, next.people ?? people),
    });
  return (
    <Form
      className="hp-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !possible) return;
        if (replace) ask(true);
        else build();
      }}
    >
      <div className="hp-fields">
        <Field
          label="Minutes"
          error={validTime(minutes) ? null : "Enter 5 to 120 minutes."}
        >
          <input
            type="number"
            required
            min={5}
            max={120}
            step={1}
            inputMode="numeric"
            disabled={busy}
            value={minutes || ""}
            onChange={(event) =>
              patch({ minutes: event.currentTarget.valueAsNumber || 0 })
            }
          />
        </Field>
        <SelectField
          label="People"
          disabled={busy}
          value={String(people)}
          options={["1", "2", "3"].map((value) => ({ value, label: value }))}
          onValueChange={(value) => patch({ people: Number(value) })}
        />
      </div>
      <Switch
        label="Goalie included"
        disabled={busy}
        checked={goalie}
        onCheckedChange={(goalie) => patch({ goalie })}
      />
      {!goalie && (
        <SelectField
          label="Space"
          disabled={busy}
          value={small ? "Small area" : "Any space"}
          options={["Any space", "Small area"].map((value) => ({
            value,
            label: value,
          }))}
          onValueChange={(value) => patch({ small: value === "Small area" })}
        />
      )}
      <ToggleGroup
        label="Skills"
        labels={["All skills", "Basics"]}
        active={Number(basics)}
        set={(index) => {
          if (!busy) patch({ basics: index === 1 });
        }}
      />
      <Names draft={draft} change={change} busy={busy} state={state} />
      {validTime(minutes) && !possible && (
        <p className="hp-warning">
          No drills fit after 4 min for warm-up and resets.
        </p>
      )}
      <Button
        type="submit"
        disabled={busy || !possible}
        variant={replace ? "secondary" : "primary"}
      >
        {replace ? "Rebuild session" : "Build session"}
      </Button>
      {dirty && (
        <div className="hp-actions">
          <Button
            disabled={busy || !canSave(draft)}
            variant="primary"
            onClick={save}
          >
            Save changes
          </Button>
          <Button disabled={busy} variant="quiet" onClick={reset}>
            Discard changes
          </Button>
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          title="Replace the drills in your plan?"
          confirm="Rebuild session"
          busy={busy}
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            build();
          }}
        />
      )}
    </Form>
  );
}
