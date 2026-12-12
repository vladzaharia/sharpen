import { SUB_DISCARD, SUB_HELD } from "../../../src/copy";
import { clock, dayLabel } from "../../team/format";
import { Button, Notice } from "../../ui";
import type { Op } from "../queue-store";

/** "9:40 AM" today, "Thu 9:45 PM" on another day, in the server's zone. */
export function whenWords(seconds: number, zone: string, now: number) {
  const day = (at: number) => dayLabel(at, zone);
  const same = day(seconds) === day(now);
  return same
    ? clock(seconds, zone)
    : `${day(seconds).split(" ")[0]} ${clock(seconds, zone)}`;
}

export function UnclaimedSubs() {
  return (
    <Notice tone="warning">
      Some earlier changes have no account. Check the list and make them again.
    </Notice>
  );
}

/** A change the server refused to take back from the queue: said once, with the way to drop it. */
export function HeldNotice({
  ops,
  held,
  discard,
}: {
  ops: Op[];
  held: string | null;
  discard: (ids: string[]) => void;
}) {
  const mine = ops.filter((op) => op.opId === held);
  if (!mine.length) return null;
  return (
    <div className="gd-subs-held">
      <Notice tone="warning">{SUB_HELD}</Notice>
      <Button variant="quiet" onClick={() => discard(ops.map((op) => op.opId))}>
        {SUB_DISCARD}
      </Button>
    </div>
  );
}
