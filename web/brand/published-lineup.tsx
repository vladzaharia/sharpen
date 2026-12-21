import { useState } from "react";
import { JerseyDisc } from "../../packages/ui/src/jersey-disc";
import { runningLateWords } from "../../src/copy";
import {
  gameDaySlotOrder,
  isSkaterSlot,
  slotLine,
  slotTitle,
} from "../../src/team/lineup-slots";
import { Badge, Button } from "../ui";
import {
  type RinkSlot,
  rinkLines,
  rinkPositionForSlot,
  rinkPositionName,
  TacticalRink,
} from "./rink";

/** A null name is an explicitly vacant place. A missing place is unknown. */
export type PublishedSlot = Pick<
  RinkSlot,
  "number" | "name" | "mine" | "lateMinutes" | "runningLate" | "onSelect"
> & { slot: string };
type Places = { slots: readonly PublishedSlot[]; openGoal?: boolean };

/** Show my unit first, then keep my choice as the game refreshes. */
export function PublishedRink({
  slots,
  openGoal,
  selection,
}: Places & {
  selection?: { line?: number; choose: (line: number) => void };
}) {
  const [local, setLocal] = useState<number>();
  const choice = selection ? selection.line : local;
  const choose = selection?.choose ?? setLocal;
  const mine = slots.find((row) => row.mine);
  const ids = slots.map((row) => row.slot);
  const { options, positions, line } = rinkLines(
    ids,
    choice ?? (mine && slotLine(mine.slot)),
  );
  const players = slots.flatMap((row): RinkSlot[] => {
    const position = positions.get(row.slot);
    return position ? [{ ...row, position }] : [];
  });
  if (openGoal && !ids.some((id) => rinkPositionForSlot(id) === "G")) {
    players.push({ position: "G", name: null });
  }
  if (!players.length || ids.some(isSkaterSlot)) return null;
  return (
    <div className="published-rink">
      {options.length > 1 && (
        <fieldset>
          <legend className="sr-only">Show line</legend>
          <div className="segmented segmented--fill">
            {options.map(({ number, label }) => (
              <Button
                key={number}
                aria-pressed={line === number}
                onClick={() => {
                  if (line !== number) choose(number);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      <TacticalRink slots={players} />
    </div>
  );
}

function Place({ row }: { row: PublishedSlot }) {
  const position = rinkPositionForSlot(row.slot);
  if (!position && !isSkaterSlot(row.slot)) return null;
  const goalie = position === "G";
  const late = row.runningLate || (row.lateMinutes ?? 0) > 0;
  const place = (
    <span className="published-place" data-position={position}>
      {position && !goalie && (
        <span className="published-position">{rinkPositionName(position)}</span>
      )}
      {row.name === null ? (
        <Badge tone="warning">{goalie ? "Open goal" : "Open"}</Badge>
      ) : (
        <>
          <JerseyDisc
            number={row.number}
            variant={row.mine ? "me" : "default"}
          />
          <span>
            <b>{row.name || "Player"}</b>
            {row.mine && !String(row.number ?? "").trim() && (
              <span className="sr-only">, you</span>
            )}
            {late && <small>{runningLateWords(row.lateMinutes)}</small>}
          </span>
        </>
      )}
    </span>
  );
  return row.onSelect ? (
    <Button variant="quiet" className="published-tap" onClick={row.onSelect}>
      {place}
    </Button>
  ) : (
    place
  );
}

function Units({
  pairs,
  groups,
}: {
  pairs?: boolean;
  groups: Map<string, PublishedSlot[]>;
}) {
  if (!groups.size) return null;
  if (
    [...groups.values()].some((rows) =>
      rows.some((row) => isSkaterSlot(row.slot)),
    )
  ) {
    return [...groups].map(([label, rows]) => (
      <section className="published-skaters" key={label}>
        <h3>{label}</h3>
        {rows.map((row) => (
          <Place key={row.slot} row={row} />
        ))}
      </section>
    ));
  }
  return (
    <section className="published-units" data-pairs={pairs || undefined}>
      <header>
        <h3>{pairs ? "Defense" : "Forwards"}</h3>
        <span aria-hidden="true">
          {pairs ? "Left · Right" : "Left wing · Center · Right wing"}
        </span>
      </header>
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops lists with hidden markers. */}
      <ul role="list">
        {[...groups].map(([label, rows]) => (
          <li key={label}>
            <span className="published-unit">{label}</span>
            {rows.map((row) => (
              <Place key={row.slot} row={row} />
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The complete formation uses actual slot IDs, even for sparse lines and pairs. */
export function PublishedLineup({ slots, openGoal }: Places) {
  const goalies: PublishedSlot[] = [];
  const lines = new Map<string, PublishedSlot[]>();
  const pairs = new Map<string, PublishedSlot[]>();
  for (const row of slots.toSorted((a, b) =>
    gameDaySlotOrder(a.slot, b.slot),
  )) {
    const position = rinkPositionForSlot(row.slot);
    if (!position && !isSkaterSlot(row.slot)) continue;
    if (position === "G") {
      goalies.push(row);
      continue;
    }
    const units = position === "LD" || position === "RD" ? pairs : lines;
    const label = slotTitle(row.slot);
    const group = units.get(label) ?? [];
    group.push(row);
    units.set(label, group);
  }
  if (!lines.size && !pairs.size && !goalies.length && !openGoal) return null;
  return (
    <div className="published-lineup">
      {(goalies.length > 0 || openGoal) && (
        <section className="published-goalies">
          <h3>{goalies.length > 1 ? "Goalies" : "Goalie"}</h3>
          {goalies.length ? (
            goalies.map((row) => <Place key={row.slot} row={row} />)
          ) : (
            <Badge tone="warning">Open goal</Badge>
          )}
        </section>
      )}
      <Units groups={lines} />
      <Units pairs groups={pairs} />
    </div>
  );
}
