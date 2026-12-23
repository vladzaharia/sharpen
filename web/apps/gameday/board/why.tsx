import { useState } from "react";
import { DraftSheet } from "../../hone/draft";
import { HoneMark } from "../../hone/mark";
import type { Game } from "../ops";
import type { Line } from "./model";

const TOGETHER = {
  press1: "exits together",
  press2: "exits together",
  retrieval: "first passes",
  support: "clear outlets",
} as const;
/** Where a rope leaves the sweater, in feet of the drawn ice. */
const AT = {
  LW: [22, 18],
  C: [42.5, 24],
  RW: [63, 18],
  LD: [29, 37],
  RD: [56, 37],
  G: [42.5, 49],
} as const;

/** What the players of this line did together, tied to their sweaters. */
export function WhyTag({ game, line }: { game: Game; line?: Line }) {
  const [open, setOpen] = useState(false);
  const draft = game.draftInsights;
  if (
    !line ||
    !draft ||
    game.team?.hone !== "plus" ||
    game.team.coaching === false ||
    game.honeEnabled === false ||
    game.method !== "smart" ||
    game.roster?.revision !== draft.revision
  )
    return null;
  const unit = draft.units?.find(
    ({ slots, seen, unclear }) =>
      seen > 0 &&
      !unclear &&
      slots.every((slot) =>
        line.spots.some((spot) => spot.slot === slot && spot.personId),
      ),
  );
  const what = unit && TOGETHER[unit.key as keyof typeof TOGETHER];
  if (!unit || !what) return null;
  const ropes = line.spots.flatMap((spot) =>
    spot.at && unit.slots.includes(spot.slot) ? [AT[spot.at]] : [],
  );
  return (
    <>
      <svg className="rally-board__ropes" viewBox="0 0 85 75.5" aria-hidden>
        {ropes.map(([x, y]) => (
          <path key={`${x}-${y}`} d={`M${x} ${y}L42.5 28`} />
        ))}
      </svg>
      <button
        type="button"
        className="rally-board__why"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span>
          <HoneMark plus size={20} />
          <b>
            {unit.hits} of {unit.seen}
          </b>
        </span>
        <small>{what}</small>
      </button>
      {open && (
        <DraftSheet draft={draft} game={game} onClose={() => setOpen(false)}>
          {null}
        </DraftSheet>
      )}
    </>
  );
}
