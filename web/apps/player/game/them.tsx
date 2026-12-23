import { Poster } from "../../../../packages/ui/src";
import { PlayerCoach } from "../../hone/entry";
import type { PlayerGame } from "../api";
import { plural } from "../shared";
import { Figures } from "./figures";
import { useView } from "./view";
import { threat } from "./words";

type Skaters = NonNullable<PlayerGame["opponent"]>["skaters"];

/** Who scores for them this season, the one to watch first. */
export function ThemBody({ skaters }: { skaters: Skaters }) {
  const { data } = useView();
  const star = threat(skaters);
  return (
    <div className="stride-game-before__them">
      {star && (
        <div className="stride-game-before__star">
          <Poster lines={["Watch", star.name]} />
          <p>
            {plural(star.goals, "goal")} in {plural(star.games, "game")}
          </p>
        </div>
      )}
      <div className="stride-game-before__board">
        <Figures
          label={`Leaders of ${data.game.opponent}`}
          name="Leaders"
          columns={[
            ["GP", "Games played"],
            ["G", "Goals"],
            ["A", "Assists"],
            ["P", "Points"],
          ]}
          rows={skaters.map(({ name, games, goals, assists, points }) => ({
            key: name,
            name,
            figures: [games, goals, assists, points],
          }))}
        />
      </div>
      <PlayerCoach row={data.game} />
    </div>
  );
}
