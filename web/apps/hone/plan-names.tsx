import type { CSSProperties } from "react";
import { Button, Sweater } from "../../../packages/ui/src";
import { type Draft, type Editor, label } from "./practice/session";

/** Who skates: a sweater on a hook for each, and an empty hanger until a name
 * is chosen. A hook is the person's own list. */
export function PlanNames({
  draft,
  editor,
  change,
  own,
}: {
  draft: Draft;
  editor: Editor;
  change: (next: Draft) => void;
  /** Whose own plan it is: named already, and never taken out of it. */
  own?: string;
}) {
  const { participants } = draft;
  const { people, goalie } = draft.setup;
  const { state, busy } = editor;
  if (!state.roster.length) return null;
  return (
    <div className="hone-plan__names">
      <fieldset
        className="hone-plan__hooks"
        style={{ "--n": people } as CSSProperties}
      >
        <legend className="sr-only">People</legend>
        {Array.from({ length: people }, (_, index) => {
          const slot =
            goalie && !index
              ? "Goalie"
              : `Skater ${index + 1 - Number(goalie)}`;
          const selected = participants[index];
          const person = state.roster.find((p) => p.id === selected);
          const choices = state.roster.filter(
            (p) => p.id === selected || !participants.includes(p.id),
          );
          return (
            <span
              key={slot}
              className="hone-plan__hook"
              data-empty={person ? undefined : true}
              style={{ "--i": index } as CSSProperties}
            >
              {person ? (
                <Sweater
                  key={person.id}
                  className="hone-plan__cloth"
                  number={person.number}
                  side="back"
                />
              ) : (
                <svg
                  className="hone-plan__hanger"
                  viewBox="0 0 62 34"
                  aria-hidden
                >
                  <path d="M31 3v6L3 27c-2 1-1 4 1 4h54c2 0 3-3 1-4L31 9" />
                </svg>
              )}
              <b aria-hidden>{person?.name ?? slot}</b>
              {/* The server stores an ordered prefix. Never move a skater into
              an empty goalie slot. */}
              <select
                aria-label={slot}
                value={selected ?? ""}
                disabled={
                  busy || index > participants.length || !choices.length
                }
                onChange={({ target }) => {
                  const next = participants.slice();
                  if (target.value) next[index] = target.value;
                  else next.splice(index);
                  change({ ...draft, participants: next });
                }}
              >
                {index >= participants.length - 1 &&
                  !(own && selected === own) && (
                    <option value="">Unnamed</option>
                  )}
                {choices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(p)}
                    {p.id === state.self?.id && " · You"}
                  </option>
                ))}
              </select>
            </span>
          );
        })}
      </fieldset>
      {participants.some((id) => id !== own) && (
        <Button
          variant="quiet"
          disabled={busy}
          onClick={() => change({ ...draft, participants: [] })}
        >
          Clear names
        </Button>
      )}
    </div>
  );
}
