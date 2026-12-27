import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Button, Group } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  clock,
  dateRange,
  dayLabel,
  gameDateTime,
  monthOf as monthWord,
} from "../../../src/core/game-clock";
import type { SeasonView } from "../../../src/team/season";
import { Crest, emojiCrest } from "../../brand";
import { ApiError, get, workspaceKey } from "../../client";
import { Task } from "../../shell/side";
import { plural } from "../../team/format";
import { scopedSearch, useWorkspace } from "../../workspace";
import { CALLED_OFF, type ListedGame, noun } from "./games-list";

export type SeasonData = SeasonView & {
  timeZone: string;
  csrf: string;
  guildId: string;
};

type ClashGame = SeasonData["clashes"][number]["own"];

export function useSeason(key: string, enabled: boolean) {
  const { guild, administrator } = useWorkspace();
  return useQuery({
    queryKey: [...workspaceKey(guild), "team-season", key, administrator],
    queryFn: ({ signal }) =>
      get<SeasonData>("/api/team/season", {
        guild,
        values: { id: key },
        signal,
      }),
    enabled,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
}

/** The games the season's lines are drawn from: the ones still on the list and the ones played. */
function useGames(season: string | null, enabled: boolean) {
  const { guild } = useWorkspace();
  return useQuery({
    queryKey: [...workspaceKey(guild), "team-season-games", season],
    queryFn: async ({ signal }) => {
      const read = (when?: string) =>
        get<{ games: ListedGame[] }>("/api/team/games", {
          guild,
          values: { season: season ?? undefined, when },
          signal,
        });
      const lists = await Promise.all(
        season ? [read(), read("past")] : [read()],
      );
      return [
        ...new Map(
          lists.flatMap((list) => list.games).map((game) => [game.id, game]),
        ).values(),
      ];
    },
    enabled,
  });
}

const keyOf = (game: ListedGame) =>
  `${game.provider}:${game.league_ref}:${game.season_ref}`;

/** A month of the year as a number that counts on. */
export function monthOf(seconds: number, timeZone: string) {
  const at = gameDateTime(Math.floor(seconds), timeZone);
  return at.year * 12 + at.month - 1;
}
const monthStart = (month: number) =>
  Date.UTC(Math.floor(month / 12), month % 12, 1) / 1000;
export const monthName = (month: number) =>
  monthWord(gameDateTime(monthStart(month), "UTC"));

/** A line of time from the start of one month to the end of another. */
export function span(from: number, to: number) {
  const start = monthStart(from);
  const length = monthStart(to + 1) - start;
  return {
    months: Array.from({ length: to - from + 1 }, (_, i) => from + i),
    x: (seconds: number) =>
      Math.min(1, Math.max(0, (seconds - start) / length)),
    monthX: (month: number) => (monthStart(month) - start) / length,
  };
}
export type Span = ReturnType<typeof span>;
export const at = (x: number, extra?: Record<string, number>) =>
  ({ "--x": x, ...extra }) as CSSProperties;

export function seasonDates(
  first: number | null,
  last: number | null,
  timeZone: string,
) {
  if (first === null) return "";
  return dateRange(
    gameDateTime(first, timeZone),
    gameDateTime(Math.max(first, last ?? first), timeZone),
    gameDateTime(Date.now() / 1000, timeZone),
  );
}

export function Lines({ line, now }: { line: Span; now?: number }) {
  return (
    <>
      {line.months.map((month) => (
        <i key={month} className="m" style={at(line.monthX(month))} />
      ))}
      {now !== undefined && <i className="now" style={at(line.x(now))} />}
    </>
  );
}

/** One line of the season's games for each of its teams. */
export function Lanes({
  data,
  act,
  fresh = false,
}: {
  data: SeasonData;
  act?: (team: SeasonData["teams"][number]) => ReactNode;
  /** The games drop onto their lines: the season has just been matched. */
  fresh?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const [sheet, setSheet] = useState<string | null>(null);
  const season = useGames(data.id, data.schedule.length > 0).data?.filter(
    (game) => keyOf(game) === data.key,
  );
  const now = Math.floor(Date.now() / 1000);
  const first = data.firstGameAt ?? data.schedule[0]?.first ?? null;
  const last = data.lastGameAt ?? data.schedule[0]?.last ?? first;
  const line =
    first === null
      ? null
      : span(
          monthOf(first, data.timeZone),
          monthOf(last ?? first, data.timeZone),
        );
  const todayIn =
    line &&
    first !== null &&
    now >= monthStart(line.months[0] ?? 0) &&
    now < monthStart((line.months.at(-1) ?? 0) + 1);
  const listed = new Set(data.teams.map((team) => team.id));
  const rows: (SeasonData["teams"][number] | { id: string; name: string })[] = [
    ...data.teams,
    ...data.schedule
      .filter((team) => !listed.has(team.teamId))
      .map((team) => ({ id: team.teamId, name: team.name })),
  ];
  const archived = data.status === "archived";
  const acts = rows.some(
    (team) => "missing" in team && team.missing && !archived && act,
  );
  const wide = rows.some(
    (team) => "missing" in team && (team.suggestion || team.missing),
  );
  const open = data.schedule.find((team) => team.teamId === sheet);
  return (
    <>
      <ul
        className="office-season__lanes"
        data-do={acts || undefined}
        data-wide={wide || undefined}
      >
        {line && (
          <li
            className="office-season__lane office-season__lane--head"
            aria-hidden
          >
            <span />
            <div className="office-season__run">
              {line.months.map((month) => (
                <i key={month} className="m" style={at(line.monthX(month))}>
                  {monthName(month)}
                </i>
              ))}
              {todayIn && (
                <i className="now" style={at(line.x(now))}>
                  <b data-left={line.x(now) > 0.8 || undefined}>Today</b>
                </i>
              )}
            </div>
            <span />
            <span />
          </li>
        )}
        {rows.map((team) => {
          const full = "missing" in team ? team : null;
          const own = data.schedule.find((item) => item.teamId === team.id);
          /* Marks stand only beside a count: both say the same. */
          const games = (own ? (season ?? []) : [])
            .filter(
              (game) =>
                game.team_id === team.id && !(game.status in CALLED_OFF),
            )
            .sort((a, b) => a.starts_at - b.starts_at);
          const held = games.filter((game) => game.problem === "held").length;
          const left = games.filter((game) => game.starts_at > now).length;
          const said = !full
            ? null
            : full.suggestion
              ? `Looks like ${full.suggestion}`
              : (full.current ??
                (full.previous && data.previous
                  ? `${full.previous} in ${data.previous.name}`
                  : full.previous));
          const small = said === team.name ? null : said;
          const count = own ? plural(own.games, "game") : "No games";
          const bare = full?.missing || !own;
          return (
            <li
              key={team.id}
              className="office-season__lane"
              data-new={fresh || undefined}
              data-bare={bare || undefined}
            >
              <div className="office-season__lane-team">
                <Crest team={emojiCrest(full ?? team)} size={34} decorative />
                <span>
                  {!full?.missing || archived ? (
                    <Link
                      to="/teams/$teamId"
                      params={{ teamId: team.id }}
                      search={scopedSearch(search, guild)}
                    >
                      {team.name}
                    </Link>
                  ) : (
                    <b>{team.name}</b>
                  )}
                  {small && <small>{small}</small>}
                </span>
              </div>
              <div
                className="office-season__run"
                role="img"
                aria-label={[
                  `${team.name}: ${count.toLowerCase()}`,
                  own && seasonDates(own.first, own.last, data.timeZone),
                  held && `${plural(held, "league change")}`,
                  own?.overlaps && plural(own.overlaps, "overlap"),
                ]
                  .filter(Boolean)
                  .join(", ")}
              >
                {line && <Lines line={line} now={todayIn ? now : undefined} />}
                {games.length > 0 && <span className="track" />}
                {line &&
                  games.map((game, i) => (
                    <span
                      key={game.id}
                      className="g"
                      style={at(line.x(game.starts_at), { "--i": i })}
                      data-past={game.starts_at < now || undefined}
                      data-tone={
                        data.clashes.some((pair) =>
                          pair.league.some((other) => other.id === game.id),
                        )
                          ? "clash"
                          : game.problem === "held" ||
                              game.status === "postponed"
                            ? "moved"
                            : undefined
                      }
                    />
                  ))}
              </div>
              <div className="office-season__lane-n">
                {bare && full && (full.suggestion || full.missing) ? (
                  <small className="is-warn">
                    {full.suggestion ? "Not linked" : "Not in season"}
                  </small>
                ) : own && last !== null && last < now ? (
                  // A season that is over keeps its games in the list.
                  <Link
                    to="/games"
                    search={{
                      ...scopedSearch(search, guild),
                      season: data.key,
                      range: "past",
                    }}
                  >
                    <b>{count}</b>
                  </Link>
                ) : (
                  <b>{count}</b>
                )}
                {own?.overlaps ? (
                  <Button variant="quiet" onClick={() => setSheet(team.id)}>
                    {plural(own.overlaps, "overlap")}
                  </Button>
                ) : held ? (
                  <small className="is-warn">
                    {plural(held, "league change")}
                  </small>
                ) : data.status === "running" && own && games.length > 0 ? (
                  <small>{left} left</small>
                ) : null}
              </div>
              <div className="office-season__lane-do">
                {full?.missing && !archived && act?.(full)}
              </div>
            </li>
          );
        })}
      </ul>
      {open && (
        <Overlaps
          team={open.name}
          pairs={data.clashes.filter((pair) => pair.teamId === open.teamId)}
          timeZone={data.timeZone}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );
}

function Overlaps({
  team,
  pairs,
  timeZone,
  onClose,
}: {
  team: string;
  pairs: SeasonData["clashes"];
  timeZone: string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const first = pairs[0]?.own;
  const to = (game: ClashGame) => ({
    to: "/games/$gameId" as const,
    params: { gameId: game.id },
    search: scopedSearch(search, guild),
  });
  const row = (game: ClashGame, from: string) => (
    <li key={game.id}>
      <Link {...to(game)}>
        <span>
          <b>{game.kind === "practice" ? "Practice" : game.opponent}</b>
          <small>{from}</small>
        </span>
        <em>{clock(game.starts_at, timeZone)}</em>
      </Link>
    </li>
  );
  return (
    <Task
      links
      title="Overlaps"
      fact={team}
      onClose={onClose}
      footer={
        first && (
          <Link className={buttonClass({ wide: true })} {...to(first)}>
            Open the {noun(first.kind)}
          </Link>
        )
      }
    >
      {pairs.map(({ own, league }) => (
        <Group
          key={own.id}
          name={dayLabel(own.starts_at, Date.now() / 1000, timeZone)}
        >
          <ul className="office-season__overlaps">
            {row(own, "Added by hand")}
            {league.map((game) => row(game, "From the league"))}
          </ul>
        </Group>
      ))}
    </Task>
  );
}
