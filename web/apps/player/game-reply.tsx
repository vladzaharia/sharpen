import { useState } from "react";
import { TIMING_CHOICES } from "../../../src/copy";
import { Task } from "../../shell/side";
import { Button, Form, SelectField, TextArea } from "../../ui";
import { SHARED } from "../page-actions";
import { useTeamText } from "../team-text";
import type { PlayerGameRow, Timing } from "./api";
import { useWrite } from "./shared";

export const timingOf = (late: boolean, early: boolean): Timing =>
  late ? (early ? "late_early" : "late") : early ? "early" : "on_time";

export function NoteModal({
  row,
  onClose,
  addressed,
}: {
  row: PlayerGameRow;
  onClose: () => void;
  /** The note stands in the address. */
  addressed?: boolean;
}) {
  const { busy, write } = useWrite();
  const sharing = useTeamText();
  const [note, setNote] = useState(row.mine?.note ?? "");
  const [seen] = useState({
    gameId: row.id,
    expectedVersion: row.mine?.version ?? null,
    expectedStartsAt: row.startsAt,
  });
  // The timing the sheet opened with: it is sent only when the player changes it here.
  const [first] = useState<Timing>(
    timingOf(row.mine?.late ?? false, row.mine?.leavesEarly ?? false),
  );
  const [timing, setTiming] = useState<Timing>(first);
  const timed = row.mine?.status !== "out";
  const removing = !!row.mine?.note && !note.trim();
  return (
    <Task
      {...(addressed && SHARED)}
      title={row.mine?.note ? "Edit note" : "Add note"}
      onClose={onClose}
      busy={busy !== null}
      unsaved={note !== (row.mine?.note ?? "") || timing !== first}
      footer={
        <>
          <Button onClick={onClose} disabled={busy !== null}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="pgame-note"
            variant="primary"
            disabled={busy !== null}
          >
            {removing ? "Remove note" : "Save"}
          </Button>
        </>
      }
    >
      <Form
        id="pgame-note"
        className="form-grid form-grid--top pgame-note"
        onSubmit={async (event) => {
          event.preventDefault();
          if (note.trim() !== row.mine?.note && !(await sharing.allow(note)))
            return;
          const outcome = await write("note", "note", {
            ...seen,
            note: note.trim(),
            ...(timed && timing !== first ? { timing } : {}),
          });
          if (outcome.ok) {
            onClose();
            outcome.notify(removing ? "Note removed." : "Note saved.");
          } else if (outcome.kind === "changed" || outcome.kind === "waits")
            onClose();
        }}
      >
        {timed ? (
          <SelectField
            label="Timing"
            value={timing}
            onValueChange={(next) => setTiming(next as Timing)}
            options={TIMING_CHOICES.map(([value, label]) => ({ value, label }))}
          />
        ) : null}
        <div className="pgame-note__body">
          <TextArea
            label="Note"
            aria-describedby="pgame-who-sees"
            rows={3}
            maxLength={60}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <p id="pgame-who-sees" className="pgame-who-sees">
            Captains and Alternates see it.
          </p>
        </div>
      </Form>
      {sharing.dialog}
    </Task>
  );
}
