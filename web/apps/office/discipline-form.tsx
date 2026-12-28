import { CircleAlert } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  Button,
  DateField,
  NumberField,
  Segmented,
  TextArea,
} from "../../../packages/ui/src";
import { DISC_ADD } from "../../../src/copy";
import {
  today as clubToday,
  dayOfDate as day,
} from "../../../src/core/game-clock";
import { SUSPENSION_NOTE_MAX } from "../../../src/team/limits";
import { ApiError } from "../../client";
import { PersonField } from "../../shell/pick-person";
import { Styles } from "../../shell/styles";
import css from "./discipline.css?url";
import {
  type Action,
  lengthOf,
  type Member,
  type View,
} from "./discipline-data";
import { OfficePane } from "./parts/office-pane";
import type { Form } from "./suspension-side";

/** A new suspension, or the length, date and note of one that stands. */
export function SuspensionForm({
  data,
  teamName,
  members,
  today,
  action,
  form,
  lead,
  onClose,
}: {
  data: View;
  teamName: string;
  members: Member[];
  today: string;
  action: Action;
  form: Form;
  /** Stands over the first field: the team, where it is not known yet. */
  lead?: ReactNode;
  onClose: () => void;
}) {
  const { busy, run, error, reset } = action;
  const current = data.suspensions.find((row) => row.id === form.id);
  const [base, setBase] = useState(current);
  const [who, setWho] = useState(form.personId ?? "");
  const [games, setGames] = useState(String(current?.games ?? ""));
  const [open, setOpen] = useState(current?.openEnded ?? false);
  const [date, setDate] = useState(current?.onDate ?? today);
  const [note, setNote] = useState(current?.note ?? "");
  const [sent, setSent] = useState(false);
  const [refused, setRefused] = useState(false);
  const player = members.find((member) => member.personId === who);
  const changed = base && current?.version !== base.version;
  const missing = !base && !!who && !player;
  const id = useId();
  const field = error instanceof ApiError ? error.field : undefined;
  const said = (name: string) => (field === name ? error?.message : null);
  const dirty = base
    ? open !== base.openEnded ||
      date !== base.onDate ||
      note !== base.note ||
      (!open && games !== String(base.games ?? ""))
    : who !== (form.personId ?? "") || !!games || !!note || open;
  const take = (keepMine: boolean) => {
    if (!current || !base) return;
    if (
      !keepMine ||
      (open === base.openEnded && (open || games === String(base.games)))
    ) {
      setOpen(current.openEnded);
      setGames(String(current.games ?? ""));
    }
    if (!keepMine || date === base.onDate) setDate(current.onDate);
    if (!keepMine || note === base.note) setNote(current.note);
    setBase(current);
    reset();
  };
  const lost = !who && sent ? "Choose a player" : null;
  const versus = current
    ? [
        {
          name: "Length",
          saved: lengthOf(current.openEnded ? null : current.games),
          yours: lengthOf(open ? null : Number(games)),
        },
        {
          name: "Date of the penalty",
          saved: day(current.onDate, clubToday()),
          yours: day(date, clubToday()),
        },
        { name: "Note", saved: current.note, yours: note },
      ]
    : [];

  return (
    <OfficePane
      title={base ? `Edit ${base.name}’s suspension` : DISC_ADD}
      fact={lead ? undefined : teamName}
      onClose={onClose}
      busy={busy}
      unsaved={dirty}
      error={error}
      refusal={
        missing
          ? "This player is no longer on the team."
          : error &&
              !["games", "date", "note"].includes(field ?? "") &&
              !changed
            ? error.message
            : undefined
      }
      footer={
        <Button
          type="submit"
          form={id}
          className="office-discipline__wide"
          variant="primary"
          disabled={busy || missing || !!changed}
        >
          {base ? "Save" : DISC_ADD}
        </Button>
      }
    >
      <Styles href={css} />
      {changed && current && (
        <section className="office-discipline__stale" role="alert">
          <p className="office-discipline__none">
            <CircleAlert aria-hidden size={20} />
            Somebody changed this suspension
          </p>
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">Saved</th>
                <th scope="col">Yours</th>
              </tr>
            </thead>
            <tbody>
              {versus.map((row) => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  <td data-differs={row.saved !== row.yours || undefined}>
                    {row.saved || "None"}
                  </td>
                  <td>{row.yours || "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="office-discipline__two">
            <Button disabled={busy} onClick={() => take(false)}>
              Use saved
            </Button>
            <Button disabled={busy} onClick={() => take(true)}>
              Keep mine
            </Button>
          </div>
        </section>
      )}
      <form
        id={id}
        className="office-discipline__form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSent(true);
          if (!who && !base) return;
          // The same bounds as the server's, said before anything is sent.
          if (!open && !/^[1-9]\d?$/.test(games.trim()))
            return setRefused(true);
          run(
            {
              ...(base
                ? {
                    action: "susp-edit",
                    id: base.id,
                    expectedVersion: base.version,
                  }
                : { action: "susp-add", personId: who }),
              ...(open ? { openEnded: true } : { games: Number(games) }),
              date,
              note,
            },
            onClose,
          );
        }}
      >
        {lead}
        {!base && !form.personId && (
          <div>
            <PersonField
              label="Player"
              empty="Choose a player"
              people={members.map((member) => ({
                id: member.personId,
                name: member.name,
                number: member.number,
              }))}
              disabled={busy}
              value={who}
              onChange={(value) => {
                reset();
                setWho(value);
              }}
            />
            {lost && (
              <p className="office-discipline__error" role="alert">
                <CircleAlert aria-hidden size={16} />
                {lost}
              </p>
            )}
          </div>
        )}
        <Segmented
          label="Length"
          options={[
            { value: "games", label: "Games" },
            { value: "open", label: "Until the league decides" },
          ]}
          value={open ? "open" : "games"}
          onValueChange={(value) => {
            reset();
            setOpen(value === "open");
          }}
          disabled={busy}
        />
        {!open && (
          <NumberField
            label="Games"
            hideLabel
            inputMode="numeric"
            min={1}
            max={99}
            value={games}
            disabled={busy}
            error={refused ? "Choose 1 to 99 games." : said("games")}
            onChange={(event) => {
              reset();
              setRefused(false);
              setGames(event.currentTarget.value);
            }}
          />
        )}
        <DateField
          label="Date of the penalty"
          value={date}
          max={today}
          disabled={busy}
          error={said("date") ?? undefined}
          onValueChange={(value) => {
            reset();
            setDate(value);
          }}
        />
        <TextArea
          label="Note, seen by managers, Captains and Alternates"
          rows={2}
          maxLength={SUSPENSION_NOTE_MAX}
          value={note}
          disabled={busy}
          error={said("note")}
          onChange={(event) => {
            reset();
            setNote(event.currentTarget.value);
          }}
        />
      </form>
    </OfficePane>
  );
}
