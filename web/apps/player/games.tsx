import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useContext, useEffect, useRef, useState } from "react";
import { DateField } from "../../../packages/ui/src";
import {
  LEADERS_EMPTY,
  LEADERS_GOALIES,
  LEADERS_SKATERS,
  matchupName,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import { Crest, DayBlock, gameTime, JerseyDisc } from "../../brand";
import { ApiError } from "../../client";
import { playerPaths } from "../../routes";
import { Segmented } from "../../team/segmented";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Form,
  Modal,
  Panel,
  SelectField,
} from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch, useWorkspace } from "../../workspace";
import { CalendarTime } from "../calendar/row";
import {
  type GamesParams,
  type GamesSegment,
  gamesQuery,
  type PlayerGameRow,
  type PlayerGames,
  type SkipGame,
} from "./api";
import { PlayerApp } from "./app";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import { gamesParams, gamesSearch } from "./game-search";
import { NoGames } from "./no-games";
import {
  AnswerBlock,
  addDays,
  clock,
  DutyLine,
  dateShort,
  dayKey,
  dayNumber,
  GameClock,
  GameResult,
  GuestGame,
  monthName,
  myLineWords,
  NoShowBadge,
  needsAnswer,
  opponentTeam,
  ownTeam,
  PlayerEmpty,
  PlayerLoading,
  playerSearch,
  plural,
  previousTime,
  Reconfirm,
  TimeChangedBadge,
  useNow,
  useWrite,
  WaitlistLine,
  weekday,
} from "./shared";

const SEGMENTS: { value: GamesSegment; label: string }[] = [
  { value: "upcoming", label: "Upcoming" },
  { value: "results", label: "Results" },
  { value: "leaders", label: "Leaders" },
];
const ALL = "all";

function SkipGames({
  games,
  team,
  onClose,
}: {
  games: SkipGame[];
  team: string;
  onClose: () => void;
}) {
  const { busy, write, reload } = useWrite();
  const [range, setRange] = useState({ from: "", to: "" });
  const [checked, setChecked] = useState<string[]>([]);
  const [asking, setAsking] = useState<SkipGame[] | null>(null);
  const candidates = games.filter(
    (game) => team === ALL || game.teamId === team,
  );
  const within = ({ from, to }: typeof range) =>
    candidates.filter((game) => {
      const date = dayKey(game.startsAt, game.timeZone);
      return (!from || date >= from) && (!to || date <= to);
    });
  const dates = (next: typeof range) => {
    setRange(next);
    setChecked(next.from && next.to ? within(next).map((game) => game.id) : []);
  };
  const shown = within(range);
  const selected = shown.filter((game) => checked.includes(game.id));
  const submit = async (chosen: SkipGame[], confirmed = false) => {
    if (!chosen.length || busy !== null) return;
    if (!confirmed && chosen.some((game) => game.published)) {
      setAsking(chosen);
      return;
    }
    const outcome = await write(
      "skip",
      "skip-games",
      {
        gameIds: chosen.map((game) => game.id),
        ...(team === ALL ? {} : { teamId: team }),
        ...(range.from && range.to ? range : {}),
        expected: chosen.map(({ version, startsAt, published }) => ({
          version,
          startsAt,
          published,
        })),
        ...(confirmed ? { confirmed: true } : {}),
      },
      { waitForRead: true },
    );
    if (outcome.ok) {
      outcome.notify(`Skipped ${plural(outcome.data.skipped, "game")}.`);
      onClose();
    } else if (outcome.kind === "changed" || outcome.kind === "confirm") {
      setAsking(null);
      setChecked([]);
      if (outcome.kind === "confirm") await reload();
    }
  };
  const when = (game: SkipGame) =>
    `${dateShort(game.startsAt, game.timeZone)} · ${clock(game.startsAt, game.timeZone)}`;
  if (asking) {
    const published = asking.filter((game) => game.published);
    return (
      <ConfirmDialog
        title={
          published.length === 1
            ? "Drop out of the lineup?"
            : `Drop out of ${published.length} lineups?`
        }
        confirm={`Skip ${plural(asking.length, "game")}`}
        tone="danger"
        busy={busy !== null}
        onClose={() => setAsking(null)}
        onConfirm={() => void submit(asking, true)}
      >
        {published.map((game) => (
          <p key={game.id}>
            {matchupName(game.teamName, game)} · {when(game)}
          </p>
        ))}
      </ConfirmDialog>
    );
  }
  return (
    <Modal
      title="Skip games"
      onClose={onClose}
      busy={busy !== null}
      footer={
        <>
          <Button onClick={onClose} disabled={busy !== null}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="player-skip"
            variant="primary"
            disabled={busy !== null || !selected.length}
          >
            Skip games
          </Button>
        </>
      }
    >
      <Form
        id="player-skip"
        className="player-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(selected);
        }}
      >
        <DateField
          label="From"
          required={!!range.to}
          max={range.to || undefined}
          value={range.from}
          disabled={busy !== null}
          onValueChange={(from) => dates({ ...range, from })}
        />
        <DateField
          label="To"
          required={!!range.from}
          min={range.from || undefined}
          value={range.to}
          disabled={busy !== null}
          onValueChange={(to) => dates({ ...range, to })}
        />
        <fieldset className="player-skip" disabled={busy !== null}>
          <legend>
            {shown.length
              ? `${plural(selected.length, "game")} selected`
              : "No games on these dates"}
          </legend>
          {shown.map((game) => (
            <label key={game.id} className="player-skip__choice">
              <input
                type="checkbox"
                value={game.id}
                checked={checked.includes(game.id)}
                onChange={(event) =>
                  setChecked(
                    event.target.checked
                      ? [...checked, game.id]
                      : checked.filter((id) => id !== game.id),
                  )
                }
              />
              <span>
                <b>{matchupName(game.teamName, game)}</b>
                <span>{when(game)}</span>
                {game.published ? (
                  <span>In the lineup</span>
                ) : game.away ? (
                  <span>Already skipped</span>
                ) : null}
              </span>
            </label>
          ))}
        </fieldset>
      </Form>
    </Modal>
  );
}

/** Keep the game link and its controls separate keyboard targets. */
function GameItem({
  row,
  compact = false,
  score,
  children,
}: {
  row: PlayerGameRow;
  compact?: boolean;
  score?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const rail = !compact && needsAnswer(row);
  const date = dateShort(row.startsAt, row.timeZone);
  const place = gamePlaceLink(row, "games");
  return (
    <li
      className={`player-game${rail ? " player-game--rail" : ""}${cancelled || compact ? " player-game--quiet" : ""}`}
    >
      <div className="player-tv-row">
        <GameDetailsLink
          className="player-teams player-tv"
          origin="games"
          gameId={row.id}
        >
          <time
            className="player-tv__day"
            dateTime={dayKey(row.startsAt, row.timeZone)}
            title={date}
          >
            <DayBlock
              weekday={weekday(row.startsAt, row.timeZone)}
              date={dayNumber(row.startsAt, row.timeZone)}
            />
            {monthName(row.startsAt, row.timeZone)}
          </time>
          <span className="player-tv__match">
            <span className="player-tv__side">
              <Crest team={ownTeam(row)} size={22} decorative />
              <b>
                {row.kind === "practice"
                  ? matchupName(row.teamName, row)
                  : row.teamName}
              </b>
            </span>
            {row.kind !== "practice" && (
              <>
                <span className="player-tv__vs">vs</span>
                <span className="player-tv__side">
                  <Crest team={opponentTeam(row)} size={22} decorative />
                  <b>{row.opponent || OPPONENT_FALLBACK}</b>
                </span>
              </>
            )}
          </span>
        </GameDetailsLink>
        <span className="player-tv__when">
          {score ??
            (cancelled ? (
              <s>{clock(row.startsAt, row.timeZone)}</s>
            ) : (
              <CalendarTime startsAt={row.startsAt} timeZone={row.timeZone} />
            ))}
          {!place && row.place && (
            <span className="player-tv__place">{row.place}</span>
          )}
        </span>
        {place && <span className="player-tv__place">{place}</span>}
      </div>
      {cancelled ? (
        <Badge>{row.state === "cancelled" ? "Cancelled" : "Postponed"}</Badge>
      ) : (
        children
      )}
    </li>
  );
}

function UpcomingRow({
  row,
  compact,
  now,
}: {
  row: PlayerGameRow;
  compact: boolean;
  now: number;
}) {
  const stage = gameTime({ ...row, now, practice: row.kind === "practice" });
  const underway = stage.stage === "started" || stage.stage === "ended";
  const showNotes =
    row.reconfirm ||
    row.previousStartsAt ||
    row.waitlist ||
    row.duties.length > 0;
  return (
    <GameItem
      row={row}
      compact={compact}
      score={underway ? <b>{stage.label}</b> : null}
    >
      {!compact && showNotes ? (
        <div className="player-game__notes">
          {row.reconfirm ? <TimeChangedBadge /> : null}
          {row.previousStartsAt ? <s>was {previousTime(row)}</s> : null}
          <WaitlistLine row={row} />
          {row.duties.map((duty) => (
            <DutyLine duty={duty} key={duty} as="span" />
          ))}
        </div>
      ) : null}
      {row.guest ? (
        <GuestGame row={row} />
      ) : !compact && stage.stage === "scheduled" ? (
        row.reconfirm ? (
          <Reconfirm row={row} />
        ) : (
          <AnswerBlock
            row={row}
            label={`Your answer for ${matchupName(row.teamName, row)}, ${dateShort(row.startsAt, row.timeZone)}`}
          />
        )
      ) : null}
    </GameItem>
  );
}

function Upcoming({ data }: { data: PlayerGames }) {
  const { guild } = useWorkspace();
  const now = useNow(useContext(GameClock));
  if (!data.games.length)
    return (
      <PlayerEmpty
        action={
          <Link
            className="button button--primary"
            to={playerPaths.schedule}
            search={playerSearch(guild)}
          >
            View calendar
          </Link>
        }
      >
        No games coming up.
      </PlayerEmpty>
    );
  const divider = data.divider;
  const before =
    divider === null
      ? data.games
      : data.games.filter((row) => row.startsAt < divider);
  const after =
    divider === null ? [] : data.games.filter((row) => row.startsAt >= divider);
  return (
    <Panel className="player-games__panel">
      <ul
        className="player-rows player-games__list"
        aria-label="Upcoming games"
      >
        {before.map((row) => (
          <UpcomingRow key={row.id} row={row} compact={false} now={now} />
        ))}
        {divider !== null && after.length ? (
          <li className="player-divider" aria-label="Further out">
            After{" "}
            {dateShort(addDays(divider, data.timeZone, -1), data.timeZone)}
          </li>
        ) : null}
        {after.map((row) => (
          <UpcomingRow key={row.id} row={row} compact now={now} />
        ))}
      </ul>
    </Panel>
  );
}

function Results({ data }: { data: PlayerGames }) {
  if (!data.games.length) return <Empty>No games played yet.</Empty>;
  return (
    <Panel className="player-games__panel">
      <ul className="player-rows player-games__list" aria-label="Results">
        {data.games.map((row) => {
          const words = myLineWords(row.myLine);
          return (
            <GameItem key={row.id} row={row} score={<GameResult row={row} />}>
              {words || row.mark ? (
                <p className="player-game__line">
                  {row.mark ? <NoShowBadge /> : <span>{words}</span>}
                </p>
              ) : null}
            </GameItem>
          );
        })}
      </ul>
    </Panel>
  );
}

const SHOWN = 5;

function Who({
  personId,
  name,
  numeral,
  mine,
}: {
  personId: string;
  name: string;
  numeral?: string;
  mine: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="player-who"
      to={playerPaths.person}
      params={{ personId }}
      search={playerSearch(guild)}
    >
      <JerseyDisc
        number={numeral}
        size={32}
        variant={mine ? "me" : "default"}
      />
      <span className="player-who__name">{name}</span>
    </Link>
  );
}

function Leaders({ data }: { data: PlayerGames }) {
  const [all, setAll] = useState(false);
  const leaders = data.leaders;
  if (!leaders || (!leaders.points.length && !leaders.goalies.length))
    return <Empty>{LEADERS_EMPTY}.</Empty>;
  const skaters = leaders.points;
  const shown = all ? skaters : skaters.slice(0, SHOWN);
  const top = [...skaters].sort((a, b) => b.goals - a.goals)[0];
  const goalLeader =
    top && top.goals > 1
      ? `${top.name.split(" ")[0]} leads with ${plural(top.goals, "goal")}.`
      : null;
  const goalies = leaders.goalies;
  const shutouts = goalies.some((line) => line.shutouts !== undefined);
  const best = [...goalies].sort(
    (a, b) => (b.shutouts ?? 0) - (a.shutouts ?? 0),
  )[0];
  const shutoutLeader = best?.shutouts
    ? `${best.name.split(" ")[0]} has ${plural(best.shutouts, "shutout")}.`
    : null;
  return (
    <div className="player-leaders">
      {skaters.length ? (
        <Panel>
          <table className="player-table">
            <thead>
              <tr>
                <th scope="col" className="player-table__title">
                  <h2>{LEADERS_SKATERS}</h2>
                </th>
                <th scope="col" title="Games played">
                  GP
                </th>
                <th scope="col" title="Goals">
                  G
                </th>
                <th scope="col" title="Assists">
                  A
                </th>
                <th scope="col" title="Points">
                  P
                </th>
              </tr>
              {goalLeader ? (
                <tr className="player-table__summary">
                  <td colSpan={5}>
                    <p className="player-note">
                      <b>{goalLeader}</b>
                    </p>
                  </td>
                </tr>
              ) : null}
            </thead>
            <tbody>
              {shown.map((line) => (
                <tr
                  key={line.personId}
                  className={line.mine ? "player-table__me" : undefined}
                >
                  <th scope="row">
                    <Who
                      personId={line.personId}
                      name={line.name}
                      numeral={line.numeral}
                      mine={line.mine === true}
                    />
                  </th>
                  <td>{line.games}</td>
                  <td>{line.goals}</td>
                  <td>{line.assists}</td>
                  <td>
                    <b>{line.points}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {skaters.length > SHOWN ? (
            <Button
              variant="quiet"
              className="player-more"
              aria-expanded={all}
              onClick={() => setAll((was) => !was)}
            >
              {all ? "Top 5" : `All ${skaters.length} skaters`}
            </Button>
          ) : null}
        </Panel>
      ) : null}
      {goalies.length ? (
        <Panel>
          <table className="player-table player-table--goalies">
            <thead>
              <tr>
                <th scope="col" className="player-table__title">
                  <h2>{LEADERS_GOALIES}</h2>
                </th>
                <th scope="col" title="Games played">
                  GP
                </th>
                <th scope="col" title="Save percentage">
                  Sv%
                </th>
                {shutouts ? (
                  <th scope="col" title="Shutouts">
                    SO
                  </th>
                ) : null}
              </tr>
              {shutoutLeader ? (
                <tr className="player-table__summary">
                  <td colSpan={shutouts ? 4 : 3}>
                    <p className="player-note">
                      <b>{shutoutLeader}</b>
                    </p>
                  </td>
                </tr>
              ) : null}
            </thead>
            <tbody>
              {goalies.map((line) => (
                <tr
                  key={line.personId}
                  className={line.mine ? "player-table__me" : undefined}
                >
                  <th scope="row">
                    <Who
                      personId={line.personId}
                      name={line.name}
                      numeral={line.numeral}
                      mine={line.mine === true}
                    />
                  </th>
                  <td>{line.games}</td>
                  <td>{line.savePct ?? "–"}</td>
                  {shutouts ? (
                    <td>
                      <b>{line.shutouts ?? 0}</b>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}
    </div>
  );
}

export function GamesPage() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const params = gamesParams(search);
  const { segment, team, season } = params;
  const [skipping, setSkipping] = useState(false);
  const select = (selection: GamesParams) => {
    if (
      selection.segment === segment &&
      selection.team === team &&
      selection.season === season
    )
      return;
    void navigate({
      to: playerPaths.games,
      search: scopedSearch(search, guild, gamesSearch(selection)),
      resetScroll: false,
    });
  };
  // A segment, team or season has its own list: nothing carries over while it loads.
  const games = useQuery(gamesQuery(guild, params));
  const data = games.data;
  // The team list outlives a load, so the control bar keeps its shape.
  const known = useRef(data);
  if (data || known.current?.guildId !== guild) known.current = data;
  const teams = (data ?? known.current)?.teams ?? [];
  const leaders = segment === "leaders";
  const seasons = segment === "upcoming" ? [] : (known.current?.seasons ?? []);
  const pickedSeason =
    season ?? (leaders ? (data?.season ?? seasons[0]?.id) : null) ?? ALL;
  // Old bookmarks can outlive a membership or a season. Recover once from
  // a rejected filter. The next read remains scoped to the current viewer.
  const missingTeam =
    team &&
    ((games.error instanceof ApiError && games.error.status === 400) ||
      (data && !teams.some((entry) => entry.id === team)));
  const missingSeason =
    data && season && !seasons.some((entry) => entry.id === season);
  useEffect(() => {
    if ((!missingTeam && !missingSeason) || !isCurrent()) return;
    void navigate({
      to: playerPaths.games,
      replace: true,
      search: (current) =>
        scopedSearch(
          current,
          guild,
          gamesSearch({ segment, team: missingTeam ? undefined : team }),
        ),
    });
  }, [missingTeam, missingSeason, isCurrent, navigate, guild, segment, team]);
  // A team that left the list (or a new server) falls back to all.
  const picked = team && teams.some((entry) => entry.id === team) ? team : ALL;
  const selected =
    teams.find((entry) => entry.id === picked) ??
    (leaders
      ? (teams.find((entry) => entry.id === data?.leaders?.teamId) ?? teams[0])
      : undefined);
  if (
    data &&
    !games.isError &&
    !teams.length &&
    !data.games.length &&
    !data.leaders
  )
    return (
      <PlayerApp title="Games">
        <NoGames teams={teams} />
      </PlayerApp>
    );
  return (
    <PlayerApp
      title="Games"
      team={selected}
      teamLoading={games.isLoading && !known.current}
      actions={
        segment === "upcoming" &&
        known.current?.segment === segment &&
        known.current.skip?.length ? (
          <Button disabled={!data} onClick={() => setSkipping(true)}>
            Skip games
          </Button>
        ) : null
      }
    >
      <div className="player-games">
        <div
          className={`player-games__bar${data ? "" : " player-games__bar--pending"}`}
        >
          <Segmented label="Games" hideLabel>
            {SEGMENTS.map((option) => (
              <Button
                key={option.value}
                aria-pressed={option.value === segment}
                onClick={() => select({ ...params, segment: option.value })}
              >
                {option.label}
              </Button>
            ))}
          </Segmented>
          {teams.length > 1 ? (
            <SelectField
              label="Team"
              hideLabel
              className="player-games__team"
              value={selected?.id ?? ALL}
              onValueChange={(next) =>
                select({ segment, team: next === ALL ? undefined : next })
              }
              options={[
                ...(leaders ? [] : [{ value: ALL, label: "All teams" }]),
                ...teams.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                })),
              ]}
            />
          ) : null}
          {seasons.length > (leaders ? 1 : 0) ? (
            <SelectField
              label="Season"
              hideLabel
              className="player-games__team"
              value={pickedSeason}
              onValueChange={(next) =>
                select({ ...params, season: next === ALL ? undefined : next })
              }
              options={[
                ...(leaders ? [] : [{ value: ALL, label: "All seasons" }]),
                ...seasons.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                })),
              ]}
            />
          ) : null}
        </div>
        {games.isPending || missingTeam || missingSeason ? (
          <PlayerLoading hero={false} />
        ) : games.isError ? (
          <Failure error={games.error} retry={() => void games.refetch()} />
        ) : segment === "upcoming" ? (
          <GameClock value={games.data.serverClock}>
            <Upcoming data={games.data} />
          </GameClock>
        ) : segment === "results" ? (
          <Results data={games.data} />
        ) : (
          <Leaders data={games.data} />
        )}
      </div>
      {skipping && data && segment === "upcoming" ? (
        <SkipGames
          games={data.skip ?? []}
          team={picked}
          onClose={() => setSkipping(false)}
        />
      ) : null}
    </PlayerApp>
  );
}
