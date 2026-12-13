import { JerseyDisc, type RollCall } from "../../brand";
import {
  MARK_WORDS,
  type Mark,
  markWord,
  nextMark,
  type SyncState,
} from "./ops";

const DISC: Record<NonNullable<Mark> | "none", RollCall> = {
  none: "notMarked",
  here: "here",
  late: "late",
  no_show: "noShow",
  excused: "excused",
};

/** What the next tap does, said as the button's action. */
export const nextAction = (status: Mark, runningLate = false) => {
  const next = nextMark(status, runningLate);
  return next ? `Mark ${MARK_WORDS[next].toLowerCase()}` : "Clear";
};

/**
 * The roll-call disc: the jersey number on a disc that shows the mark, and the tap
 * target that moves the row to the next one (Not marked, Here, Late, No-show, Excused).
 * A player who is running late and not yet marked shows Late as a suggestion.
 */
export function RollDisc({
  arrival,
  name,
  number,
  status,
  runningLate = false,
  sync = "saved",
  describedBy,
  onTap,
}: {
  arrival?: boolean;
  name: string;
  number: string | null | undefined;
  status: Mark;
  runningLate?: boolean;
  sync?: SyncState;
  /** The element that says whether the mark is saved. */
  describedBy?: string;
  onTap: () => void;
}) {
  const suggest = !status && runningLate;
  const label = `${number ? `#${number} ` : ""}${name}: ${suggest ? "running late, not marked" : markWord(status).toLowerCase()}. ${nextAction(status, runningLate)}`;
  return (
    <button
      type="button"
      data-tour={arrival ? "gd-roll-status" : undefined}
      className={`roll-disc roll-disc--${sync}${suggest ? " roll-disc--suggest" : ""}`}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={onTap}
    >
      <span className="roll-disc__face" aria-hidden>
        <JerseyDisc
          number={number}
          rollCall={status || !number ? DISC[status ?? "none"] : undefined}
        />
      </span>
    </button>
  );
}
