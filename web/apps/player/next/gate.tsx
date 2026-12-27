import { Sweater } from "../../../../packages/ui/src";
import { rinkInks } from "../../../shell/inks";
import type { PlayerGameRow } from "../api";
import { clothOf, ordinal } from "../shared";
import { useHome } from "./context";
import { numberOf } from "./parts";

/** The door in the boards, who goes through it right before me, and I. */
export function Gate({ game, place }: { game: PlayerGameRow; place: number }) {
  const { me } = useHome();
  const first = Math.max(1, place - 1);
  return (
    <div
      className="stride-next__gate"
      data-ice=""
      style={rinkInks}
      role="img"
      aria-label={`You are ${ordinal(place)} at the gate`}
    >
      <hr />
      {Array.from({ length: place - first + 1 }, (_, index) => {
        const at = first + index;
        const mine = at === place;
        return (
          <span key={at} aria-hidden="true" data-at={index}>
            <Sweater
              side="back"
              number={mine ? numberOf(game, me) : undefined}
              colors={clothOf(game.teamColor)}
            />
            <i data-me={mine || undefined}>{mine ? "You" : ordinal(at)}</i>
          </span>
        );
      })}
    </div>
  );
}
