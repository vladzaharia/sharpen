import { User } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Notice,
  Plate,
  SelectField,
  WasNow,
} from "../../../packages/ui/src";
import {
  HELD_CHOICE,
  heldChoiceTitle,
  KEEP_OURS,
  LIFT_SUSPENSION,
  USE_LEAGUE,
} from "../../../src/copy";
import { today } from "../../../src/core/game-clock";
import { PersonField } from "../../shell/pick-person";
import { dateLabel as day } from "../../team/format";
import {
  type Action,
  type Held,
  lengthOf,
  type Member,
  type View,
} from "./discipline-data";

const CHOICES = ["person", "origin", "pair"] as const;
const isChoice = (field: string): field is (typeof CHOICES)[number] =>
  CHOICES.includes(field as (typeof CHOICES)[number]);

const show = (field: string, value: unknown) =>
  field === "games"
    ? lengthOf(typeof value === "number" ? value : null)
    : day(String(value), today());

/** A held change carries its original version until the reviewer closes it. */
export function LeagueChanges({
  data,
  teamName,
  members,
  action,
  only,
}: {
  data: View;
  teamName: string;
  members: Member[];
  action: Action;
  /** On a player's record, that player's changes and no name on them. */
  only?: string;
}) {
  const { busy, error, reset, run } = action;
  const [applying, setApplying] = useState<Held | null>(null);
  const [target, setTarget] = useState("");
  const ruling = (row: Held) =>
    data.suspensions.find((entry) => entry.id === row.suspensionId);
  const rows = data.reviews.filter(
    (row) => !only || (ruling(row)?.personId ?? row.personId) === only,
  );
  const current = data.reviews.find((row) => row.id === applying?.id);
  const changed = applying && current?.version !== applying.version;
  const member = (row: Held) =>
    members.find((one) => one.personId === row.personId);
  const nameOf = (row: Held) =>
    row.field === "person"
      ? (row.leagueLabel ?? `League player ${String(row.league)}`)
      : (member(row)?.name ??
        ruling(row)?.name ??
        data.record.find((entry) => entry.personId === row.personId)?.name ??
        "Player");
  const label = (row: Held) =>
    isChoice(row.field)
      ? HELD_CHOICE
      : row.field === "listed"
        ? LIFT_SUSPENSION
        : USE_LEAGUE;
  const what = (row: Held) => {
    const own = ruling(row);
    if (row.field === "games" || row.field === "date")
      return (
        <WasNow
          was={show(row.field, row.yours)}
          now={
            <span className="office-discipline__warn">
              {show(row.field, row.league)}
            </span>
          }
        />
      );
    if (row.field === "listed")
      return own
        ? `${day(own.onDate, today())} is no longer on the league’s list`
        : "No longer on the league’s list";
    if (row.field === "origin")
      return `The league has ${row.leagueLabel ?? String(row.league)}`;
    if (row.field === "pair") {
      const league = row.league as { games: number; onDate: string };
      return `League: ${lengthOf(league.games)}, ${day(league.onDate, today())}`;
    }
    return own
      ? `${lengthOf(own.openEnded ? null : own.games)}, ${day(own.onDate, today())}`
      : null;
  };
  const close = () => {
    setApplying(null);
    reset();
  };
  const decide = (row: Held, decision: "apply" | "keep", done?: () => void) =>
    run(
      {
        action: "susp-review",
        reviewId: row.id,
        decision,
        version: row.version,
        ...(isChoice(row.field) ? { target } : {}),
      },
      done,
    );
  if (!rows.length && !applying) return null;
  return (
    <section data-tour="office-league-ruling">
      <h3 className="office-discipline__head">
        {rows.length === 1 ? "League change" : "League changes"}
        {rows.length > 1 && <small>{rows.length}</small>}
      </h3>
      <ul className="office-discipline__rows">
        {rows.map((row) => {
          const number = member(row)?.number;
          const missing = isChoice(row.field) && !row.options?.length;
          const choice = isChoice(row.field);
          return (
            <li
              key={row.id}
              className="office-discipline__change"
              data-choice={choice || undefined}
              data-only={only ? true : undefined}
            >
              {!only &&
                (row.field !== "person" && number ? (
                  <Plate number={number} size={36} />
                ) : (
                  <User aria-hidden size={20} />
                ))}
              <span className="office-discipline__who">
                {!only && <b>{nameOf(row)}</b>}
                <small className="office-discipline__what">{what(row)}</small>
              </span>
              {missing ? (
                <span className="office-discipline__end">No matches</span>
              ) : (
                <span className="office-discipline__decide">
                  {!choice && (
                    <Button disabled={busy} onClick={() => decide(row, "keep")}>
                      {KEEP_OURS}
                    </Button>
                  )}
                  <Button
                    disabled={busy}
                    onClick={() => {
                      reset();
                      setTarget("");
                      setApplying(row);
                    }}
                  >
                    {label(row)}
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {applying && (
        <ConfirmDialog
          title={
            isChoice(applying.field)
              ? heldChoiceTitle(applying.field, nameOf(applying))
              : `${label(applying)} for ${nameOf(applying)}?`
          }
          cancel="Back"
          confirm={changed ? "Refresh" : label(applying)}
          tone={applying.field === "listed" && !changed ? "danger" : "primary"}
          busy={busy}
          disabled={
            !changed &&
            isChoice(applying.field) &&
            !current?.options?.some((option) => option.value === target)
          }
          error={changed ? null : error}
          onClose={close}
          onConfirm={() => {
            if (!changed) return decide(applying, "apply", close);
            action.reread();
            close();
          }}
        >
          {applying.field === "games" || applying.field === "date" ? (
            <dl className="office-discipline__versus">
              <div>
                <dt>
                  {ruling(applying)?.teamId === data.teamId
                    ? teamName
                    : "Current"}
                </dt>
                <dd>{show(applying.field, applying.yours)}</dd>
              </div>
              <div>
                <dt>League</dt>
                <dd>{show(applying.field, applying.league)}</dd>
              </div>
            </dl>
          ) : (
            <p>{what(applying)}</p>
          )}
          {changed ? (
            <Notice tone="error">This change was updated.</Notice>
          ) : (
            applying.options &&
            (applying.field === "person" ? (
              <PersonField
                label="Player"
                empty="Choose one"
                people={applying.options.map((option) => {
                  const one = members.find(
                    (item) => item.personId === option.value,
                  );
                  return {
                    id: option.value,
                    name: one?.name ?? option.label,
                    number: one?.number,
                  };
                })}
                disabled={busy}
                value={target}
                onChange={setTarget}
              />
            ) : (
              <SelectField
                label={applying.field === "origin" ? "Team" : "Suspension"}
                empty="Choose one"
                options={applying.options}
                disabled={busy}
                value={target}
                onValueChange={setTarget}
              />
            ))
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}
