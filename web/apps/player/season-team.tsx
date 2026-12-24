import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { CSSProperties } from "react";
import { Failure, Sweater } from "../../../packages/ui/src";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { wearOf } from "../../../packages/ui/src/wear";
import { playerPaths } from "../../routes";
import { useFrame } from "../../shell/frame";
import { useWorkspace } from "../../workspace";
import { gamesQuery, type MyTeam } from "./api";
import { clubSearch } from "./shared";

export type Mate = {
  personId: string;
  name: string;
  numeral: string;
  mine: boolean;
};

/** By number, those without one last. 0 and 00 are numbers. */
export function bySweater(
  a: { numeral: string; name: string },
  b: { numeral: string; name: string },
) {
  const at = ({ numeral }: { numeral: string }) => {
    const number = Number.parseInt(numeral, 10);
    return Number.isNaN(number) ? 1000 : number;
  };
  return at(a) - at(b) || a.name.localeCompare(b.name);
}

/** Everyone who played for the team this season, by number. */
export function useMates(team: string | undefined) {
  const { guild } = useWorkspace();
  const read = useQuery({
    ...gamesQuery(guild, { segment: "leaders", ...(team && { team }) }),
    enabled: !!team,
  });
  const leaders = read.data?.leaders;
  const mates = new Map<string, Mate>();
  for (const row of [...(leaders?.points ?? []), ...(leaders?.goalies ?? [])])
    if (row.personId)
      mates.set(row.personId, {
        personId: row.personId,
        name: row.name,
        numeral: row.numeral ?? "",
        mine: !!row.mine,
      });
  return {
    read,
    season: read.data?.seasons?.[0]?.name,
    mates: [...mates.values()].sort(bySweater),
  };
}
export type Mates = ReturnType<typeof useMates>;

/** The sweaters on the rail. */
export function TeamRail({
  team,
  mates: { mates, read },
}: {
  team?: MyTeam;
  mates: Mates;
}) {
  const { guild } = useWorkspace();
  const wide = !!useFrame().pane;
  const many = wide ? 7 : 4;
  if (read.isError && !read.data)
    return (
      <div className="stride-season__rail">
        <Failure error={read.error} retry={() => void read.refetch()} />
      </div>
    );
  const racks = Array.from(
    { length: Math.ceil(mates.length / many) },
    (_, at) => mates.slice(at * many, (at + 1) * many),
  );
  return (
    <div
      className="stride-season__rail"
      aria-busy={read.isLoading || undefined}
    >
      {racks.map((rack, row) => (
        <ul
          key={rack[0]?.personId}
          className="stride-season__rail-rack"
          data-plain=""
          style={{ "--n": many } as CSSProperties}
        >
          {rack.map((mate, column) => (
            <li
              key={mate.personId}
              data-wear={wearOf(mate.personId)}
              style={
                { "--i": column, "--at": row * many + column } as CSSProperties
              }
            >
              <Link
                to={mate.mine ? playerPaths.profile : playerPaths.person}
                params={mate.mine ? {} : { personId: mate.personId }}
                search={clubSearch(guild, { ...(team && { team: team.id }) })}
                data-me={mate.mine || undefined}
              >
                <Sweater
                  number={mate.numeral}
                  name={mate.name}
                  colors={team?.jerseyColors?.home}
                />
                <b>
                  {mate.mine
                    ? "You"
                    : sweaterNameAmong(
                        mate.name,
                        mates.map(({ name }) => name),
                      )}
                </b>
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
