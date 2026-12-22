import { useId } from "react";
import { type Blockable, sayBlocked } from "./blocked.js";
import { Slab } from "./slab.js";

/** 30 stands for half an hour or more. */
export type LateMinutes = 0 | 5 | 10 | 15 | 20 | 30;

const options = ([0, 5, 10, 15, 20, 30] as const).map((minutes) => ({
  value: `${minutes}` as const,
  label: minutes === 0 ? "On time" : minutes === 30 ? "30+" : `${minutes}`,
  say:
    minutes === 0
      ? undefined
      : minutes === 30
        ? "30 minutes or more"
        : `${minutes} minutes`,
}));
const key = (minutes: LateMinutes | null) =>
  minutes === null ? null : (`${minutes}` as const);

/** How late somebody will be. A press is the answer, so an arrow key only
 * moves the focus. */
export function LatePick({
  label = "Minutes late",
  value,
  onChange,
  pending = null,
  blocked,
}: {
  label?: string;
  value: LateMinutes | null;
  onChange: (minutes: LateMinutes) => void;
  pending?: LateMinutes | null;
} & Blockable) {
  const note = useId();
  return (
    <>
      <Slab
        label={label}
        options={options}
        value={key(value)}
        pending={key(pending)}
        onChange={(next) => onChange(Number(next) as LateMinutes)}
        buttons
        big
        lead
        note={blocked && note}
        onBlocked={blocked ? () => sayBlocked(blocked) : undefined}
      />
      {blocked && (
        <span hidden id={note}>
          {blocked}
        </span>
      )}
    </>
  );
}
