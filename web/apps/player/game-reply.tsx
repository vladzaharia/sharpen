import { NotebookPen } from "lucide-react";
import { useState } from "react";
import { TIMING_CHOICES } from "../../../src/copy";
import { Button, Form, Modal, SelectField, TextArea } from "../../ui";
import { useTeamText } from "../team-text";
import type { PlayerGameRow, Timing } from "./api";
import { GameAnswer, type useAnswerer, useWrite } from "./shared";

const timingOf = (late: boolean, early: boolean): Timing =>
  late ? (early ? "late_early" : "late") : early ? "early" : "on_time";

function NoteModal({
  row,
  onClose,
}: {
  row: PlayerGameRow;
  onClose: () => void;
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
  return (
    <Modal
      title={row.mine?.note ? "Edit note" : "Add note"}
      onClose={onClose}
      busy={busy !== null}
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
            Save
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
            outcome.notify("Note saved.");
          } else if (outcome.kind === "changed") onClose();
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
    </Modal>
  );
}

/** Quick game responses and the private note stay together on Home and Game details. */
export function GameReply({
  full,
  row,
  value,
  busy,
  answer,
}: Pick<ReturnType<typeof useAnswerer>, "value" | "busy" | "answer"> & {
  row: PlayerGameRow;
  full: boolean;
}) {
  const [noting, setNoting] = useState(false);
  return (
    <div className="pgame-mine__bar">
      <GameAnswer
        guide={full ? "full" : "open"}
        value={value}
        busy={busy}
        answer={answer}
      />
      <Button
        variant="quiet"
        aria-haspopup="dialog"
        disabled={busy !== null || value === null}
        onClick={() => setNoting(true)}
      >
        <NotebookPen size={17} aria-hidden />{" "}
        {row.mine?.note ? "Edit note" : "Add note"}
      </Button>
      {noting && <NoteModal row={row} onClose={() => setNoting(false)} />}
    </div>
  );
}
