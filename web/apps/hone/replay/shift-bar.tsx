import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import { Button, IconButton } from "../../../../packages/ui/src";
import { shiftDetail, shiftWindow } from "./game-log";
import { Spans } from "./ice-map";
import type { Desk } from "./use-desk";

export type ShiftDesk = Pick<
  Desk,
  | "log"
  | "groups"
  | "shift"
  | "chooseShift"
  | "running"
  | "sequenceKey"
  | "setQueue"
>;

/** One shift, the ones beside it, and all of them after each other. */
export function ShiftBar({
  desk,
  leave = true,
}: {
  desk: ShiftDesk;
  /** Not where the way back to the whole game stands beside it. */
  leave?: boolean;
}) {
  const { shift, chooseShift, running, sequenceKey, setQueue } = desk;
  const count = desk.log.shifts.length;
  if (!count) return null;
  return (
    <div className="hone-rink__bar">
      <IconButton
        variant="quiet"
        label="Previous shift"
        disabled={!shift}
        onClick={() => shift && chooseShift(shift - 1)}
      >
        <ChevronLeft size={22} aria-hidden />
      </IconButton>
      <p role="status">
        {shift === undefined ? (
          count === 1 ? (
            "1 shift"
          ) : (
            `${count} shifts`
          )
        ) : (
          <>
            Shift {shift + 1} <span>of {count}</span>
          </>
        )}
      </p>
      <IconButton
        variant="quiet"
        label="Next shift"
        disabled={shift !== undefined && shift + 1 >= count}
        onClick={() => chooseShift(shift === undefined ? 0 : shift + 1)}
      >
        <ChevronRight size={22} aria-hidden />
      </IconButton>
      {leave && shift !== undefined && !running && (
        <Button variant="quiet" onClick={() => chooseShift(undefined)}>
          Full game
        </Button>
      )}
      {running ? (
        <Button onClick={() => setQueue(undefined)}>Stop after shift</Button>
      ) : (
        sequenceKey && (
          <Button onClick={() => chooseShift(0, true)}>
            <Play size={17} aria-hidden /> Play all
          </Button>
        )
      )}
    </div>
  );
}

/** Every shift with its length; the ones not timed have none to show. */
export function ShiftRows({ desk }: { desk: Desk }) {
  const { log, index, shift, chooseShift, groups } = desk;
  const rows = log.shifts.flatMap((entry) => {
    const span = shiftWindow(entry, index.seconds);
    const number = entry.shift;
    if (!span || number === undefined) return [];
    return {
      ...span,
      key: number,
      detail: shiftDetail(log, { ...entry, detail: undefined }),
      current: shift === number,
      press: () => chooseShift(number),
    };
  });
  if (!rows.length) return null;
  return (
    <section aria-label="Shifts">
      <h3 className="hone-room__panel-head">
        Shifts <span>{rows.length}</span>
      </h3>
      <Spans label="Shifts" rows={rows} />
      <Estimates groups={groups} />
    </section>
  );
}

export function Estimates({ groups }: Pick<Desk, "groups">) {
  const count = groups.find((g) => g.id === "shifts")?.estimated;
  if (!count) return null;
  return (
    <p className="hone-room__meta">
      {count === 1
        ? "1 estimated start or end"
        : `${count} estimated starts or ends`}
    </p>
  );
}
