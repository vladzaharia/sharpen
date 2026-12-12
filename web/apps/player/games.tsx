import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  LEADERS_EMPTY,
  LEADERS_GOALIES,
  LEADERS_SKATERS,
} from "../../../src/copy";
import { Crest, JerseyDisc, motionClass } from "../../brand";
import { playerPaths } from "../../routes";
import { Segmented } from "../../team/segmented";
import {
  Badge,
  Button,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Panel,
  SelectField,
  toast,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  type GamesParams,
  type GamesSegment,
  gamesQuery,
  type PlayerGameRow,
  type PlayerGames,
} from "./api";
import { PlayerApp } from "./app";
import { NoGames } from "./no-games";
import {
  AnswerBlock,
  addDays,
  clock,
  DutyLine,
  dateShort,
  GameClock,
  GuestGame,
  myLineWords,
  NoShowBadge,
  needsAnswer,
  opponentTeam,
  ownTeam,
  PlayerEmpty,
  PlayerLoading,
  plural,
  Reconfirm,
  TimeChangedBadge,
  useWrite,
  waitlistWords,
} from "./shared";
import "./css/games.css";

const SEGMENTS: { value: GamesSegment; label: string }[] = [
  { value: "upcoming", label: "Upcoming" },
  { value: "results", label: "Results" },
  { value: "leaders", label: "Leaders" },
];
const ALL = "all";

function SkipGames({ onClose }: { onClose: () => void }) {
  const { busy, write } = useWrite();
  const [range, setRange] = useState({ from: "", to: "" });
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
            disabled={busy !== null}
          >
            Skip games
          </Button>
        </>
      }
    >
      <Form
        id="player-skip"
        className="player-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const outcome = await write("skip", "skip-games", range);
          if (outcome.ok) {
            const count = outcome.data.skipped;
            toast(count === 1 ? "Skipped 1 game." : `Skipped ${count} games.`);
            onClose();
          }
        }}
      >
        <Field label="From">
          <input
            type="date"
            required
            value={range.from}
            onChange={(event) =>
              setRange({ ...range, from: event.target.value })
            }
          />
        </Field>
        <Field label="To">
          <input
            type="date"
            required
            min={range.from || undefined}
            value={range.to}
            onChange={(event) => setRange({ ...range, to: event.target.value })}
          />
        </Field>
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
  const { guild } = useWorkspace();
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const rail = !compact && needsAnswer(row);
  const date = dateShort(row.startsAt, row.timeZone);
  return (
    <li
      className={`player-game${rail ? " player-game--rail" : ""}${cancelled || compact ? " player-game--quiet" : ""}`}
    >
      <Link
        className="player-teams player-tv"
        to={playerPaths.game}
        params={{ gameId: row.id }}
        search={scopedSearch({}, guild)}
      >
        <span className="player-tv__when">
          <b>{date}</b>
          {!score && !cancelled ? (
            <span>{clock(row.startsAt, row.timeZone)}</span>
          ) : null}
        </span>
        <span className="player-tv__match">
          <span className="player-tv__side">
            <Crest team={ownTeam(row)} size={32} decorative />
            <b>{row.teamName}</b>
          </span>
          <span className="player-tv__mid">{score ?? "vs"}</span>
          <span className="player-tv__side player-tv__side--right">
            <b>{row.opponent}</b>
            <Crest team={opponentTeam(row)} size={32} decorative />
          </span>
        </span>
        {row.place ? (
          <span className="player-tv__place">{row.place}</span>
        ) : null}
      </Link>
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
}: {
  row: PlayerGameRow;
  compact: boolean;
}) {
  const waitlist = waitlistWords(row);
  const showNotes =
    row.reconfirm || row.previousStartsAt || waitlist || row.duties.length > 0;
  return (
    <GameItem row={row} compact={compact}>
      {!compact && showNotes ? (
        <div className="player-game__notes">
          {row.reconfirm ? <TimeChangedBadge /> : null}
          {row.previousStartsAt ? (
            <s>was {clock(row.previousStartsAt, row.timeZone)}</s>
          ) : null}
          {waitlist ? <span>{waitlist}</span> : null}
          {row.duties.map((duty) => (
            <DutyLine duty={duty} key={duty} as="span" />
          ))}
        </div>
      ) : null}
      {row.guest ? (
        <GuestGame row={row} />
      ) : !compact && row.state === "scheduled" ? (
        row.reconfirm ? (
          <Reconfirm row={row} />
        ) : (
          <AnswerBlock
            row={row}
            label={`Your answer for ${row.teamName} vs ${row.opponent}, ${dateShort(row.startsAt, row.timeZone)}`}
          />
        )
      ) : null}
    </GameItem>
  );
}

function Upcoming({ data }: { data: PlayerGames }) {
  const { guild } = useWorkspace();
  if (!data.games.length)
    return (
      <PlayerEmpty
        action={
          <Link
            className="button button--primary"
            to={playerPaths.schedule}
            search={scopedSearch({}, guild)}
          >
            View schedule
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
          <UpcomingRow key={row.id} row={row} compact={false} />
        ))}
        {divider !== null && after.length ? (
          <li className="player-divider" aria-label="Further out">
            After{" "}
            {dateShort(addDays(divider, data.timeZone, -1), data.timeZone)}
          </li>
        ) : null}
        {after.map((row) => (
          <UpcomingRow key={row.id} row={row} compact />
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
          const result = row.result;
          const gf = result?.goalsFor ?? null;
          const ga = result?.goalsAgainst ?? null;
          const known = gf !== null && ga !== null;
          const word = !known
            ? null
            : gf > ga
              ? "Win"
              : gf < ga
                ? "Loss"
                : "Tie";
          const words = myLineWords(row.myLine);
          return (
            <GameItem
              key={row.id}
              row={row}
              score={
                known ? (
                  <span
                    className={`player-result player-result--${word?.toLowerCase()} ${motionClass.pop}`}
                  >
                    {word} {gf}–{ga}
                  </span>
                ) : (
                  "Final"
                )
              }
            >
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
    <span className="player-who">
      {numeral ? (
        <JerseyDisc
          number={numeral}
          size={32}
          variant={mine ? "me" : "default"}
        />
      ) : null}
      <Link
        className="player-who__name"
        to={playerPaths.person}
        params={{ personId }}
        search={scopedSearch({}, guild)}
      >
        {name}
      </Link>
    </span>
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
        <Panel className={motionClass.enter}>
          <table className="player-table">
            <thead>
              <tr>
                <th scope="col" className="player-table__title">
                  <h2>{LEADERS_SKATERS}</h2>
                </th>
                <th scope="col">GP</th>
                <th scope="col">G</th>
                <th scope="col">A</th>
                <th scope="col">P</th>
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
        <Panel className={motionClass.enter}>
          <table className="player-table">
            <thead>
              <tr>
                <th scope="col" className="player-table__title">
                  <h2>{LEADERS_GOALIES}</h2>
                </th>
                <th scope="col">GP</th>
                <th scope="col">Sv%</th>
                {shutouts ? <th scope="col">SO</th> : null}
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
  const [segment, setSegment] = useState<GamesSegment>("upcoming");
  const [team, setTeam] = useState(ALL);
  const [skipping, setSkipping] = useState(false);
  const [season, setSeason] = useState("");
  const params: GamesParams = {
    segment,
    ...(team !== ALL ? { team } : {}),
    ...(season && segment !== "upcoming" ? { season } : {}),
  };
  // A segment, team or season has its own list: nothing carries over while it loads.
  const games = useQuery(gamesQuery(guild, params));
  const data = games.data;
  // The team list outlives a load, so the control bar keeps its shape.
  const known = useRef(data);
  if (data) known.current = data;
  const teams = (data ?? known.current)?.teams ?? [];
  const leaders = segment === "leaders";
  const seasons = segment === "upcoming" ? [] : (known.current?.seasons ?? []);
  const pickedSeason = season || data?.season || seasons[0]?.id || "";
  // A team that left the list (or a new server) falls back to all.
  const picked = teams.some((entry) => entry.id === team) ? team : ALL;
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
    <PlayerApp title="Games">
      <div className="player-games">
        <div
          className={`player-games__bar${data ? "" : " player-games__bar--pending"}`}
        >
          <Segmented label="Games" hideLabel>
            {SEGMENTS.map((option) => (
              <Button
                key={option.value}
                aria-pressed={option.value === segment}
                onClick={() => setSegment(option.value)}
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
              value={leaders && picked === ALL ? (teams[0]?.id ?? ALL) : picked}
              onValueChange={setTeam}
              options={[
                ...(leaders ? [] : [{ value: ALL, label: "All teams" }]),
                ...teams.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                })),
              ]}
            />
          ) : null}
          {seasons.length > 1 ? (
            <SelectField
              label="Season"
              hideLabel
              className="player-games__team"
              value={pickedSeason}
              onValueChange={setSeason}
              options={seasons.map((entry) => ({
                value: entry.id,
                label: entry.name,
              }))}
            />
          ) : null}
          {segment === "upcoming" &&
          known.current?.segment === segment &&
          known.current.games.some(
            (row) => row.state === "scheduled" && !row.guest,
          ) ? (
            <Button disabled={!data} onClick={() => setSkipping(true)}>
              Skip games
            </Button>
          ) : null}
        </div>
        {games.isPending ? (
          <PlayerLoading hero={false} />
        ) : games.isError ? (
          <Failure error={games.error} retry={() => void games.refetch()} />
        ) : segment === "upcoming" ? (
          <GameClock value={games.data.now}>
            <Upcoming data={games.data} />
          </GameClock>
        ) : segment === "results" ? (
          <Results data={games.data} />
        ) : (
          <Leaders data={games.data} />
        )}
      </div>
      {skipping ? <SkipGames onClose={() => setSkipping(false)} /> : null}
    </PlayerApp>
  );
}
