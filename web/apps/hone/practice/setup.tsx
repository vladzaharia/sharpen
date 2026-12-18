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
import { groupLabel } from "../../../../src/training/practice";
import { fitsSession, summaries } from "../../../../src/training/summary";
import { Segmented } from "../../../team/segmented";
import {
  canBuild,
  canSave,
  type Draft,
  label,
  samePlan,
  validTime,
} from "./session";

type SetupProps = {
  draft: Draft;
  state: PracticeState;
  busy: boolean;
  change: (draft: Draft) => void;
};

function Names({ draft, state, change, busy }: SetupProps) {
  const {
    setup: { people, goalie },
    participants,
  } = draft;
  if (!state.roster.length) return null;
  const players = participants.map((id) =>
    state.roster.find((p) => p.id === id),
  );
  return (
    <details className="hp-names">
      <summary>
        Players{" "}
        <span className="hp-meta">
          {players.length
            ? players
                .map(
                  (p, index) =>
                    p && label(p) + (goalie && !index ? " (G)" : ""),
                )
                .join(", ")
            : groupLabel(people, goalie)}
        </span>
      </summary>
      <div className="hp-stack">
        {Array.from({ length: people }, (_, index) => {
          const slot =
            goalie && !index
              ? "Goalie"
              : `Skater ${index + 1 - Number(goalie)}`;
          const selected = participants[index];
          const choices = state.roster.filter(
            (p) => p.id === selected || !participants.includes(p.id),
          );
          // The server stores an ordered prefix. Never move a skater into an empty goalie slot.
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
                else next.splice(index);
                change({ ...draft, participants: next });
              }}
            />
          );
        })}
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
    </details>
  );
}

export function SessionSetup({
  dirty,
  save,
  build,
  reset,
  ...props
}: SetupProps & {
  dirty: boolean;
  save: () => void;
  build: () => void;
  reset: () => void;
}) {
  const [confirm, ask] = useState<Draft>();
  const { draft, busy, change } = props;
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
  const minimum =
    !replace && !possible && validTime(minutes)
      ? Math.min(
          ...summaries
            .filter((_, i) => fitsSession(i, setup))
            .map((d) => d.minutes),
        ) + 4
      : null;
  return (
    <Form
      className="hp-stack hp-setup"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !possible) return;
        if (replace) ask(draft);
        else build();
      }}
    >
      <div className="hp-size">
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
        <Segmented label="People" fill>
          {["Solo", "Pair", "Trio"].map((name, i) => (
            <Button
              key={name}
              disabled={busy}
              aria-pressed={people === i + 1}
              onClick={() => patch({ people: i + 1 })}
            >
              {name}
            </Button>
          ))}
        </Segmented>
      </div>
      <div className="hp-conditions">
        <Switch
          label="Goalie included"
          disabled={busy}
          checked={goalie}
          onCheckedChange={(goalie) => patch({ goalie })}
        />
        <Switch
          label="Small area"
          disabled={busy || goalie}
          checked={!goalie && small}
          onCheckedChange={(small) => patch({ small })}
        />
      </div>
      <Segmented label="Skills" hideLabel fill>
        {["All skills", "Basics"].map((name, i) => (
          <Button
            key={name}
            disabled={busy}
            aria-pressed={Number(basics) === i}
            onClick={() => patch({ basics: i === 1 })}
          >
            {name}
          </Button>
        ))}
      </Segmented>
      <Names {...props} />
      {minimum !== null && (
        <div className="hp-line">
          <span className="hp-warning" role="status">
            No drills fit.
          </span>
          {Number.isFinite(minimum) && (
            <Button disabled={busy} onClick={() => patch({ minutes: minimum })}>
              Use {minimum} min
            </Button>
          )}
        </div>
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
            variant={replace ? "primary" : "secondary"}
            onClick={save}
          >
            Save changes
          </Button>
          <Button disabled={busy} variant="quiet" onClick={reset}>
            Discard changes
          </Button>
        </div>
      )}
      {confirm && possible && samePlan(confirm, draft) && (
        <ConfirmDialog
          title="Replace the drills in your plan?"
          confirm="Rebuild session"
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            build();
          }}
        />
      )}
    </Form>
  );
}
