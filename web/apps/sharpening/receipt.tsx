import {
  ArrowRight,
  CircleSlash,
  Repeat,
  ScanLine,
  Send,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "../../../packages/ui/src";
import { cycles, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import type { EventRoster, ProfileContext } from "../../client";
import type { priorWork } from "../../player";
import { HollowConfirmation } from "../../sharpening";
import { Task } from "../../shell/side";
import { inches } from "./bench/art";
import { useNeedsSignal } from "./bench/context";
import { Jot } from "./bench/jot";
import { Ring } from "./bench/ring";
import type { PairSet } from "./jobs";
import {
  HollowTiles,
  MainButton,
  NoteField,
  PassStep,
  Said,
} from "./pair-parts";
import { type Trouble, usePairWork, type WorkRead } from "./pair-work";
import { SelectedTours, WorkTours } from "./work-tours";

export type Receipt = NonNullable<ReturnType<typeof priorWork>>;
type Shown = {
  receipt: Receipt;
  number: string;
  letter?: "C" | "A";
  session: boolean;
  zone: string;
};

/** What was recorded, as it was recorded. */
function ReceiptBody({ receipt, number, letter, session, zone }: Shown) {
  const cut = receipt.outcome === "sharpened";
  const rows: [string, ReactNode][] = [
    ["Recorded at", clock(receipt.completedAt / 1000, zone)],
    [
      "Booked",
      receipt.booked
        ? inches(receipt.booked)
        : session
          ? WALK_IN
          : `${WALK_IN}, no session`,
    ],
  ];
  if (cut) {
    if (receipt.actual) rows.push(["Cut", inches(receipt.actual)]);
    if (receipt.passes) rows.push(["Passes", receipt.passes]);
    if (receipt.pairs && receipt.pairs > 1) rows.push(["Pairs", receipt.pairs]);
    if (receipt.usage) rows.push(["Ring usage", cycles(receipt.usage)]);
  }
  return (
    <div data-tour={receipt.booked ? "grind-receipt" : "grind-walk-receipt"}>
      <p className="grind-receipt__stamp">
        {cut && receipt.actual ? (
          <Ring id={receipt.actual} figures />
        ) : (
          <CircleSlash className="grind-receipt__none" aria-hidden />
        )}
        <b>{cut ? "Sharpened" : "Not sharpened"}</b>
      </p>
      <dl className="grind-receipt__rows">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function ReceiptTask({
  name,
  note,
  tour,
  walked = false,
  onClose,
  onCorrect,
  onAgain,
  onNext,
  onUndo,
  undoing = false,
  quiet,
  ...shown
}: Shown & {
  name: string;
  note?: string | null;
  tour: { player: string; event?: string; slot?: number };
  /** A Walk-in of this session. */
  walked?: boolean;
  onClose: () => void;
  onCorrect?: () => void;
  onAgain?: () => void;
  /** Back to the camera, for the next pair. */
  onNext?: () => void;
  /** The pair waits again, while the server still takes it back. */
  onUndo?: () => void;
  undoing?: boolean;
  quiet?: boolean;
}) {
  const { receipt } = shown;
  const noSignal = useNeedsSignal("Correcting a record needs a signal");
  return (
    <Task
      title={`${name}’s receipt`}
      paint="steel"
      className="grind-pair"
      fact={<WorkTours />}
      onClose={onClose}
      footer={
        (onUndo || onCorrect || onAgain || onNext || quiet) && (
          <>
            {onUndo && (
              <Button size="big" wide disabled={undoing} onClick={onUndo}>
                <Undo2 aria-hidden />
                Undo
              </Button>
            )}
            {onCorrect && (
              <Button
                size="big"
                wide
                blocked={noSignal}
                data-tour="grind-correct"
                onClick={onCorrect}
              >
                Correct
              </Button>
            )}
            {onAgain && (
              <Button
                variant={onNext ? undefined : "primary"}
                size="big"
                wide
                onClick={onAgain}
              >
                <Repeat aria-hidden />
                Sharpen again
              </Button>
            )}
            {onNext && (
              <Button variant="primary" size="big" wide onClick={onNext}>
                <ScanLine aria-hidden />
                Scan next
              </Button>
            )}
            {quiet && (
              <Button variant="primary" size="big" wide onClick={onClose}>
                Done
              </Button>
            )}
          </>
        )
      }
    >
      <SelectedTours
        {...tour}
        completed={receipt.completedAt}
        review={
          receipt.booked
            ? "booking"
            : walked || receipt.outcome === "sharpened"
              ? "walk"
              : "cancelled"
        }
      />
      <ReceiptBody {...shown} />
      {note && <Jot>{note}</Jot>}
    </Task>
  );
}

/** Turns one outcome into the other. The hollow and the passes are asked only when there are any. */
export function CorrectTask({
  work,
  context,
  player,
  event,
  name,
  note,
  late,
  stop,
  onBack,
  onDone,
  quiet,
  ...shown
}: Shown & {
  quiet?: boolean;
  work: WorkRead;
  context: ProfileContext;
  player: string;
  event: EventRoster;
  name: string;
  note: string;
  /** An undo came too late. */
  late: boolean;
  stop?: Trouble;
  onBack: () => void;
  onDone: (outcome: "sharpened" | "skipped") => void;
}) {
  const { receipt } = shown;
  const [draft, keep] = useState<PairSet>({});
  const fix = usePairWork({
    work,
    context,
    player,
    event,
    correcting: true,
    stop,
    draft,
    keep,
    onDone,
  });
  const noSignal = useNeedsSignal("Correcting a record needs a signal");
  const [asking, setAsking] = useState(false);
  const { trouble, busy, locked, valid } = fix;
  const cut = receipt.outcome === "sharpened";
  const final = trouble && !trouble.fix;
  const said =
    trouble?.said ?? (late ? `${name} already has the message.` : "");
  const back = (
    <Button size="big" disabled={busy} onClick={onBack}>
      Back
    </Button>
  );
  return (
    <Task
      title={`Correct ${name}`}
      paint="steel"
      className={`grind-pair grind-pair--fix${trouble || said ? " grind-pair--said" : ""}`}
      busy={busy}
      onClose={onBack}
      footer={
        <>
          {said && <Said>{said}</Said>}
          {!final && back}
          <MainButton
            trouble={trouble}
            busy={busy}
            blocked={noSignal}
            onBack={onBack}
            label={cut ? "Not sharpened" : "Sharpened"}
            plain={cut}
            disabled={locked || (!cut && !valid)}
            onPress={() =>
              !cut && fix.changed ? setAsking(true) : fix.record(cut)
            }
          />
        </>
      }
    >
      {asking && (
        <HollowConfirmation
          name={name}
          booked={fix.booking?.hollow_id ?? fix.holes.current}
          actual={fix.hollow}
          passes={fix.passes}
          busy={busy}
          error={null}
          onConfirm={() => {
            setAsking(false);
            fix.record(false);
          }}
          onClose={() => setAsking(false)}
        />
      )}
      {final ? (
        <ReceiptBody {...shown} />
      ) : (
        <>
          {cut ? (
            <div className="grind-receipt__flip" data-tour="grind-outcome">
              <span>
                {receipt.actual && <Ring id={receipt.actual} figures />}
                <b>Sharpened</b>
              </span>
              <ArrowRight aria-label="to" />
              <span>
                <CircleSlash className="grind-receipt__none" aria-hidden />
                <b>Not sharpened</b>
              </span>
            </div>
          ) : (
            <div data-tour="grind-outcome">
              <HollowTiles
                catalog={context.hollows}
                rings={context.equipment?.rings}
                work={fix}
              />
              <PassStep work={fix} meter={false} />
            </div>
          )}
          <NoteField work={fix} note={note} />
          <ul className="grind-receipt__fallout">
            {cut && !!receipt.usage && receipt.actual && (
              <li>
                <Undo2 aria-hidden />
                {`${cycles(receipt.usage)} ${receipt.usage === 1 ? "goes" : "go"} back on the ${inches(receipt.actual)} ring.`}
              </li>
            )}
            {/* A Walk-in is sent no message. */}
            {work.booking && (
              <li>
                <Send aria-hidden />
                {`${name} gets a message.`}
              </li>
            )}
          </ul>
        </>
      )}
    </Task>
  );
}
