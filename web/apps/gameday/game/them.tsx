import type { CSSProperties, ReactElement } from "react";
import {
  Group,
  ListRow,
  Plate,
  RowList,
  SweaterNumber,
} from "../../../../packages/ui/src";
import { dayLabel } from "../../../../src/core/game-clock";
import type { Game } from "../ops";
import { Figures } from "./after";

const LEAD = [
  ["GP", "Games played", "games"],
  ["G", "Goals", "goals"],
  ["A", "Assists", "assists"],
  ["P", "Points", "points"],
] as const;

/** Whom to watch on the other bench: the first by their number, the others in rows. */
export function Leaders({
  rows,
  color,
}: {
  rows: Game["watch"];
  color?: string | null;
}) {
  const [ace, ...rest] = rows;
  if (!ace) return null;
  const number = /^\d{1,3}$/.test(ace.number?.trim() ?? "")
    ? String(ace.number).trim()
    : undefined;
  return (
    <div className="rally-game__them">
      <div className="rally-game__ace" data-number={number ? "" : undefined}>
        <div className="rally-game__ace-in">
          {number && (
            <SweaterNumber
              number={number}
              colors={{ primary: color ?? "", secondary: "#ffffff" }}
              label={`Number ${number}`}
            />
          )}
          <div
            className="rally-game__ace-words"
            style={{ "--long": ace.name.length } as CSSProperties}
          >
            <h3>{ace.name}</h3>
            <Figures
              items={LEAD.map(([short, long, key]) => ({
                label: short,
                long,
                value: ace[key],
              }))}
            />
          </div>
        </div>
      </div>
      {rest.length > 0 && (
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
            {rest.map((player) => (
              <tr key={player.name}>
                <th scope="row">
                  <span>
                    {player.number && (
                      <Plate number={player.number} size={32} />
                    )}
                    {player.name}
                  </span>
                </th>
                {LEAD.map(([short, , key]) => (
                  <td key={short}>{player[key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const ENDED: Record<string, string> = { OT: "overtime", SO: "shootout" };

/** How the last games against them ended, ours first. */
export function LastTime({
  rows,
  crest,
}: {
  rows: NonNullable<Game["meetings"]>;
  crest: ReactElement;
}) {
  if (!rows.length) return null;
  return (
    <Group name="Last time" className="rally-game__last">
      <RowList label="Last time" cells={{ lead: true, fact: true }}>
        {rows.map((row) => {
          const won = row.goalsFor - row.goalsAgainst;
          return (
            <ListRow
              key={row.id}
              lead={crest}
              name={`${won > 0 ? "Won" : won < 0 ? "Lost" : "Tied"} ${row.goalsFor}–${row.goalsAgainst}`}
              meta={
                ENDED[row.decidedIn ?? ""] && `In ${ENDED[row.decidedIn ?? ""]}`
              }
              fact={dayLabel(row.startsAt, row.timeZone)}
            />
          );
        })}
      </RowList>
    </Group>
  );
}
