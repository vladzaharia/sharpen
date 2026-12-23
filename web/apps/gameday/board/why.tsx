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
/** Where a sweater stands, in feet of the drawn ice. */
const AT = {
  LW: [14, 19],
  C: [42.5, 14],
  RW: [71, 19],
  LD: [22, 43],
  RD: [63, 43],
  G: [42.5, 60],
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
          <path key={`${x}-${y}`} pathLength={1} d={`M${x} ${y}L42.5 28`} />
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
