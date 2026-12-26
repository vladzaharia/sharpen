import { useState } from "react";
import { type LateMinutes, LatePick, Refusal } from "../../../packages/ui/src";
import {
  LEAVES_EARLY,
  RUNNING_LATE,
  runningLateWords,
  TIMING_CHOICES,
} from "../../../src/copy";
import { Task } from "../../shell/side";
import { Button, Form, SelectField, Switch, TextArea } from "../../ui";
import { SHARED } from "../page-actions";
import { useTeamText } from "../team-text";
import type { PlayerGameRow, Timing } from "./api";
import { useAnswerer, useWrite } from "./shared";

export const timingOf = (late: boolean, early: boolean): Timing =>
  late ? (early ? "late_early" : "late") : early ? "early" : "on_time";

/** How late, picked the same way as on the game itself: a press is the answer. */
function Minutes({ row }: { row: PlayerGameRow }) {
  const { row: now, isBusy, runningLate, onTime } = useAnswerer(row);
  const [pressed, setPressed] = useState<LateMinutes | null>(null);
  const said = now.mine?.runningLate;
  return (
    <LatePick
      value={said ? ((said.minutes ?? null) as LateMinutes | null) : 0}
      pending={isBusy("running-late") ? pressed : null}
      onChange={(next) => {
        setPressed(next);
        void (next === 0 ? onTime() : runningLate(next));
      }}
    />
  );
}

export function NoteModal({
  row,
  onClose,
  addressed,
  tonight,
}: {
  row: PlayerGameRow;
  onClose: () => void;
  /** The note stands in the address. */
  addressed?: boolean;
  /** The day of the game, when a player says how late with the minutes. */
  tonight?: boolean;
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
    timingOf(
      !tonight && (row.mine?.late ?? false),
      row.mine?.leavesEarly ?? false,
    ),
  );
  const [timing, setTiming] = useState<Timing>(first);
  const timed = row.mine?.status !== "out";
  const [picking, setPicking] = useState(false);
  // Minutes picked from here moved the answer on: the note goes with the new one.
  const [picked, setPicked] = useState(false);
  const late = !!row.mine?.runningLate;
  const early = timing === "early";
  const removing = !!row.mine?.note && !note.trim();
  // The answer shows before the server has it: the head stays as it opened.
  const [title] = useState(row.mine?.note ? "Edit note" : "Add note");
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Task
      {...(addressed && SHARED)}
      title={title}
      onClose={onClose}
      busy={busy !== null}
      unsaved={note !== (row.mine?.note ?? "") || timing !== first}
      footer={
        picking ? (
          <Button variant="primary" onClick={() => setPicking(false)}>
            Done
          </Button>
        ) : (
          <>
            {failed && <Refusal>{failed}</Refusal>}
            <Button
              type="submit"
              form="pgame-note"
              variant="primary"
              wide
              working={busy !== null}
            >
              {removing ? "Remove note" : "Save"}
            </Button>
          </>
        )
      }
    >
      {picking && <Minutes row={row} />}
      <Form
        hidden={picking}
        id="pgame-note"
        inert={busy !== null}
        className="form-grid form-grid--top pgame-note"
        onSubmit={async (event) => {
          event.preventDefault();
          if (note.trim() !== row.mine?.note && !(await sharing.allow(note)))
            return;
          setFailed(null);
          const outcome = await write(
            "note",
            "note",
            {
              ...seen,
              ...(picked && { expectedVersion: row.mine?.version ?? null }),
              note: note.trim(),
              ...(timed && timing !== first
                ? { timing: tonight ? timingOf(late, early) : timing }
                : {}),
            },
            { inlineFailure: true },
          );
          if (outcome.ok) {
            onClose();
            outcome.notify(removing ? "Note removed." : "Note saved.");
          } else if (outcome.kind === "failed") setFailed(outcome.message);
          else if (outcome.kind === "changed" || outcome.kind === "waits")
            onClose();
        }}
      >
        {tonight ? (
          <div className="field pgame-note__timing">
            <Button
              disabled={busy !== null}
              onClick={() => {
                setPicked(true);
                setPicking(true);
              }}
            >
              {late
                ? runningLateWords(row.mine?.runningLate?.minutes)
                : RUNNING_LATE}
            </Button>
            <Switch
              label={LEAVES_EARLY}
              checked={early}
              onCheckedChange={(next) => setTiming(timingOf(false, next))}
            />
          </div>
        ) : timed ? (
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
