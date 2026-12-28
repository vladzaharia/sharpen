import { Link, useSearch } from "@tanstack/react-router";
import { Group, ListRow, RowList } from "../../../packages/ui/src";
import { gamesLeft, SUSPENSIONS } from "../../../src/copy";
import { today } from "../../../src/core/game-clock";
import { scopedSearch } from "../../workspace";
import type { TeamDiscipline } from "./data";
import { appealLine, tally, weekDate } from "./suspension-words";

/** A player's suspensions beside their page, each one press from its own. */
export function SuspensionRows({
  guild,
  team,
  rows,
}: {
  guild: string;
  team: string;
  rows: TeamDiscipline["open"];
}) {
  const search = useSearch({ strict: false });
  return (
    <Group name={SUSPENSIONS}>
      <RowList label={SUSPENSIONS} cells={{ last: true }}>
        {rows.map((row) => {
          const next = row.matches.find((match) => !match.state);
          const appeal = appealLine(row, today().toString());
          return (
            <ListRow
              key={row.id}
              item={row.id}
              className="rally-roster__ruling"
              name={`${tally(row)}, ${gamesLeft(row.remaining).toLowerCase()}`}
              meta={
                (next || appeal) && (
                  <>
                    {next && (
                      <span>
                        Next vs {next.opponent}, {weekDate(next.date)}
                      </span>
                    )}
                    {appeal && <span>{appeal.text}</span>}
                  </>
                )
              }
              open={
                <Link
                  to="/apps/gameday/team/$view"
                  params={{ view: "discipline" }}
                  search={{
                    ...scopedSearch(search, guild, { team }),
                    suspension: row.id,
                  }}
                />
              }
            />
          );
        })}
      </RowList>
    </Group>
  );
}
