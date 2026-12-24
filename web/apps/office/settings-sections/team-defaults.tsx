import { useQuery } from "@tanstack/react-query";
import { Shirt } from "lucide-react";
import { gameDay } from "../../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import type { PageData } from "../../../settings/data";
import { ownOf } from "../../../settings/data";
import { PlaceSign } from "../../../shell/sign";
import { useWorkspace } from "../../../workspace";
import { teamQuery } from "../team-data";
import { weekGamesQuery } from "../week-games";
import type { Picture } from "./beside";
import { benchSpots, spotWords, typedNumber } from "./reads";

type Values = Record<string, unknown>;
type Maximum = number | null;

/** The next game anybody was asked about, and the maximums its team keeps for itself. */
export function useNextBench(on: boolean) {
  const { guild } = useWorkspace();
  const week = useQuery({ ...weekGamesQuery(guild), enabled: on });
  const game = on
    ? week.data?.games.find(({ seats }) => seats && seats.skaters !== null)
    : undefined;
  const page = useQuery({
    ...teamQuery(guild, game?.teamId ?? ""),
    enabled: !!game,
  });
  const team = page.data;
  const messages = team?.messages;
  // Without a signal nothing is on its way, and a read that failed once is waited for no longer.
  const waits = (query: typeof week | typeof page) =>
    query.isLoading && !query.failureCount;
  return {
    waiting: on && (waits(week) || (!!game && waits(page))),
    bench: game?.seats &&
      messages && {
        team: team.team.name,
        startsAt: game.startsAt,
        skaters: game.seats.skaters ?? 0,
        goalies: game.seats.goalies.length,
        own: (column: "max_skaters" | "max_goalies") =>
          messages.overrides.includes(column)
            ? { maximum: messages.settings[column] }
            : undefined,
      },
  };
}
type Bench = NonNullable<ReturnType<typeof useNextBench>["bench"]>;

const columns = (spots: number) => (spots > 24 ? 14 : spots > 14 ? 10 : 7);

/** The next game's bench at the maximums in the form. */
export function benchPicture(
  bench: Bench | undefined,
  data: PageData,
  values: Values,
): Picture | undefined {
  if (!bench) return;
  const stored = ownOf(data).teams;
  const maximum = (
    field: "maxSkaters" | "maxGoalies",
    column: "max_skaters" | "max_goalies",
    most: number,
  ): Maximum => {
    const own = bench.own(column);
    return own
      ? own.maximum
      : typedNumber(
          values[field],
          [1, most],
          (stored?.[field] as Maximum | undefined) ?? null,
        );
  };
  const zone = data.settings.timeZone || DEFAULT_TIMEZONE;
  return {
    title: `${gameDay(bench.startsAt, Date.now() / 1000, zone)}, ${bench.team}`,
    body: (
      <Benches
        skaters={[bench.skaters, maximum("maxSkaters", "max_skaters", 40)]}
        goalies={[bench.goalies, maximum("maxGoalies", "max_goalies", 4)]}
      />
    ),
    last: true,
  };
}

function Benches({
  skaters,
  goalies,
}: {
  skaters: [taken: number, maximum: Maximum];
  goalies: [taken: number, maximum: Maximum];
}) {
  const seats = benchSpots(...skaters);
  const nets = benchSpots(...goalies);
  const words = spotWords(...skaters);
  const spots = [
    ...seats.map((state, spot) => ({ state, spot, goal: false })),
    ...nets.map((state, spot) => ({ state, spot, goal: true })),
  ];
  return (
    <div className="office-team-defaults">
      {spots.length > 0 && (
        <ol aria-hidden="true" data-columns={columns(seats.length)}>
          {spots.map(({ state, spot, goal }) => (
            <li key={`${goal}-${spot}`} data-spot={state}>
              {goal ? (
                <PlaceSign sign="glyph:goalie-mask" name="" />
              ) : (
                <Shirt />
              )}
            </li>
          ))}
        </ol>
      )}
      <dl>
        <div>
          <dt>
            Skaters
            {words && <small>{words}</small>}
          </dt>
          <dd>{countWords(...skaters)}</dd>
        </div>
        <div>
          <dt>Goalies</dt>
          <dd>{countWords(...goalies)}</dd>
        </div>
      </dl>
    </div>
  );
}

const countWords = (taken: number, maximum: Maximum) =>
  maximum === null ? `${taken} in` : `${taken} of ${maximum}`;
