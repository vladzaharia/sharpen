import { Plate } from "../../../../packages/ui/src";
import type { Game } from "../ops";

const LEAD = [
  ["GP", "Games played"],
  ["G", "Goals"],
  ["A", "Assists"],
  ["P", "Points"],
] as const;

/** Whom to watch on the other bench. */
export function Leaders({ rows }: { rows: Game["watch"] }) {
  return (
    <table className="rally-game__leaders">
      <thead>
        <tr>
          <th scope="col">Player</th>
          {LEAD.map(([short, long]) => (
            <th key={short} scope="col">
              <abbr title={long}>{short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((player) => (
          <tr key={player.name}>
            <th scope="row">
              <span>
                {player.number && <Plate number={player.number} size={32} />}
                {player.name}
              </span>
            </th>
            <td>{player.games}</td>
            <td>{player.goals}</td>
            <td>{player.assists}</td>
            <td>{player.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
