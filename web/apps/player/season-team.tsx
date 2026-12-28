import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { CSSProperties } from "react";
import { Sweater } from "../../../packages/ui/src";
import { Poster } from "../../../packages/ui/src/poster";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { wearOf } from "../../../packages/ui/src/wear";
import { thisNamed } from "../../parts/season/top";
import { WordsWait } from "../../parts/season/waits";
import { playerPaths } from "../../routes";
import { Failed } from "../../shell/failed";
import { useFrame } from "../../shell/frame";
import { useWorkspace } from "../../workspace";
import { gamesQuery, type MyTeam } from "./api";
import { clubSearch, plural } from "./shared";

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
    season: thisNamed(read.data?.seasons ?? [])[0]?.name,
    mates: [...mates.values()].sort(bySweater),
  };
}
export type Mates = ReturnType<typeof useMates>;

/** As even as they go: eight are four and four, never seven and one. */
export function racksOf<T>(all: T[], many: number): T[][] {
  const count = Math.ceil(all.length / many);
  const small = Math.floor(all.length / count);
  const larger = all.length % count;
  let from = 0;
  return Array.from({ length: count }, (_, at) => {
    const rack = all.slice(from, from + small + (at < larger ? 1 : 0));
    from += rack.length;
    return rack;
  });
}

export const TeamFailed = ({ read }: Pick<Mates, "read">) => (
  <Failed
    under
    scene="unread"
    what="the team"
    error={read.error}
    retry={() => void read.refetch()}
  />
);

/** The rail while the team is read: its hooks and sweaters, without names. */
export function TeamWaits({ team }: { team?: MyTeam }) {
  const wide = !!useFrame().pane;
  const many = wide ? 7 : 4;
  return (
    <div
      className="stride-season__rail"
      aria-busy="true"
      style={{ "--per": many, "--racks": 3 } as CSSProperties}
    >
      <span className="sr-only" role="status">
        Loading
      </span>
      <WordsWait lines={["00 players"]} cap={wide ? 0.12 : 0.19} />
      {[0, 1, 2].map((row) => (
        <ul
          key={row}
          className="stride-season__rail-rack"
          data-plain=""
          data-waits=""
          aria-hidden="true"
          style={{ "--n": many } as CSSProperties}
        >
          {Array.from({ length: many }, (_, column) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
              key={column}
              style={
                { "--i": column, "--at": row * many + column } as CSSProperties
              }
            >
              <div>
                <Sweater number="" name="" colors={team?.jerseyColors?.home} />
                <b>{"\u00a0"}</b>
              </div>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

/** How many played, and their sweaters on the rail. */
export function TeamRail({
  team,
  mates: { mates, read },
}: {
  team?: MyTeam;
  mates: Mates;
}) {
  const { guild } = useWorkspace();
  const wide = !!useFrame().pane;
  // What each sweater hangs over, as the rack letters it.
  const names = mates.map(({ name }) => name);
  const said = new Map(
    mates.map((mate) => [
      mate.personId,
      mate.mine ? "You" : sweaterNameAmong(mate.name, names),
    ]),
  );
  // A long name takes a wider hook, so that it stays on one line and readable.
  const longest = Math.max(0, ...[...said.values()].map((name) => name.length));
  const many = (wide ? 7 : 4) - (longest > 12 ? (wide ? 2 : 1) : 0);
  if (read.isError && !read.data) return <TeamFailed read={read} />;
  const racks = racksOf(mates, many);
  return (
    <div
      className="stride-season__rail"
      aria-busy={read.isLoading || undefined}
      style={
        {
          "--per": racks[0]?.length ?? many,
          "--racks": racks.length,
        } as CSSProperties
      }
    >
      {mates.length > 0 && (
        <Poster
          as="h2"
          lede="Played this season"
          lines={[plural(mates.length, "player")]}
          cap={wide ? 0.12 : 0.19}
        />
      )}
      {racks.map((rack, row) => (
        <ul
          key={rack[0]?.personId}
          className="stride-season__rail-rack"
          data-plain=""
          style={{ "--n": rack.length } as CSSProperties}
        >
          {rack.map((mate, column) => (
            <li
              key={mate.personId}
              data-wear={wearOf(mate.personId)}
              style={
                {
                  "--i": column,
                  "--at": row * (racks[0]?.length ?? 0) + column,
                } as CSSProperties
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
                <b
                  style={
                    {
                      "--long": said.get(mate.personId)?.length,
                    } as CSSProperties
                  }
                >
                  {said.get(mate.personId)}
                </b>
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
