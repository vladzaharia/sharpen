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
import {
  AnswerBlock,
  AnswerChip,
  addDays,
  clock,
  DutyLine,
  dateShort,
  myLineWords,
  NoShowBadge,
  needsAnswer,
  numberWord,
  opponentTeam,
  ownTeam,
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

/** The TV listing: my team, the time or the score in the middle, the opponent. It opens the game. */
function Listing({ row, mid }: { row: PlayerGameRow; mid: React.ReactNode }) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="player-teams player-tv"
      to={playerPaths.game}
      params={{ gameId: row.id }}
      search={scopedSearch({}, guild)}
    >
      <span className="player-tv__side">
        <Crest team={ownTeam(row)} size={22} decorative />
        <b>{row.teamName}</b>
      </span>
      <span className="player-tv__mid">{mid}</span>
      <span className="player-tv__side player-tv__side--right">
        <b>{row.opponent}</b>
        <Crest team={opponentTeam(row)} size={22} decorative />
      </span>
    </Link>
  );
}

const whenWhere = (row: PlayerGameRow) =>
  [dateShort(row.startsAt, row.timeZone), row.place]
    .filter(Boolean)
    .join(" · ");

function GameItem({
  rail,
  quiet,
  children,
}: {
  rail?: boolean;
  quiet?: "later" | "cancelled";
  children: React.ReactNode;
}) {
  return (
    <li
      className={`player-game${rail ? " player-game--rail" : ""}${quiet ? ` player-game--${quiet}` : ""}`}
    >
      {children}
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
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const asking = needsAnswer(row);
  const unanswered = !row.mine && row.state === "scheduled";
  if (compact || cancelled)
    return (
      <GameItem quiet={cancelled ? "cancelled" : "later"}>
        <Listing
          row={row}
          mid={cancelled ? null : clock(row.startsAt, row.timeZone)}
        />
        <p className="player-game__sub">
          <span>{whenWhere(row)}</span>
          {cancelled ? (
            <Badge>
              {row.state === "cancelled" ? "Cancelled" : "Postponed"}
            </Badge>
          ) : null}
        </p>
      </GameItem>
    );
  const waitlist = waitlistWords(row);
  return (
    <GameItem rail={asking}>
      {row.reconfirm ? (
        <p>
          <TimeChangedBadge />
        </p>
      ) : null}
      {waitlist ? <p className="player-game__note">{waitlist}</p> : null}
      <Listing row={row} mid={clock(row.startsAt, row.timeZone)} />
      <div className="player-game__sub">
        <span>{whenWhere(row)}</span>
        {!asking ? <AnswerChip row={row} /> : null}
      </div>
      {row.previousStartsAt ? (
        <p className="player-game__was">
          <s>was {clock(row.previousStartsAt, row.timeZone)}</s>
        </p>
      ) : null}
      {waitlist ? <p className="player-game__chirp">Bag by the door.</p> : null}
      {row.duties.map((duty) => (
        <DutyLine className="player-game__note" duty={duty} key={duty} />
      ))}
      {row.reconfirm ? <Reconfirm row={row} /> : null}
      {unanswered && !row.reconfirm ? <AnswerBlock row={row} /> : null}
    </GameItem>
  );
}

function Upcoming({ data }: { data: PlayerGames }) {
  if (!data.games.length) return <Empty>No games coming up.</Empty>;
  const divider = data.divider;
  const before =
    divider === null
      ? data.games
      : data.games.filter((row) => row.startsAt < divider);
  const after =
    divider === null ? [] : data.games.filter((row) => row.startsAt >= divider);
  return (
    <Panel>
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

/** One short chirp after my line in a result, only where it is true. */
function resultChirp(row: PlayerGameRow, word: string | null) {
  const line = row.myLine;
  if (line?.goalie)
    return line.goalsAgainst === 0 && line.saves > 0
      ? "Nothing got past the pads."
      : null;
  if (word === "Loss") return "Short memory.";
  if (line && line.assists >= 2 && line.assists > line.goals)
    return "The apples are carrying.";
  return null;
}

function Results({ data }: { data: PlayerGames }) {
  if (!data.games.length) return <Empty>No games played yet. Fresh ice.</Empty>;
  return (
    <Panel>
      <ul className="player-rows player-games__list" aria-label="Results">
        {data.games.map((row, index) => {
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
          // One chirp for the list: the latest result carries it.
          const chirp = words && index === 0 ? resultChirp(row, word) : null;
          return (
            <GameItem key={row.id}>
              <Listing
                row={row}
                mid={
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
              />
              <p className="player-game__sub">
                <span>{whenWhere(row)}</span>
              </p>
              {words || row.mark ? (
                <p className="player-game__line">
                  {row.mark ? <NoShowBadge /> : <span>{words}</span>}
                  {chirp ? (
                    <span className="player-game__chirp">{chirp}</span>
                  ) : null}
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
    return <Empty>{LEADERS_EMPTY}. Fresh ice.</Empty>;
  const skaters = leaders.points;
  const shown = all ? skaters : skaters.slice(0, SHOWN);
  const top = [...skaters].sort((a, b) => b.goals - a.goals)[0];
  const chirp =
    top && top.goals > 1
      ? [
          `${top.name.split(" ")[0]} leads with ${plural(top.goals, "goal")}.`,
          `Bar down, ${numberWord(top.goals)} times.`,
        ]
      : null;
  const goalies = leaders.goalies;
  const shutouts = goalies.some((line) => line.shutouts !== undefined);
  const best = [...goalies].sort(
    (a, b) => (b.shutouts ?? 0) - (a.shutouts ?? 0),
  )[0];
  const goalieChirp =
    best && (best.shutouts ?? 0) > 0
      ? [
          `${best.name.split(" ")[0]} has ${plural(best.shutouts ?? 0, "shutout")}.`,
          "Nothing got past the pads.",
        ]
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
              {chirp ? (
                <tr className="player-table__chirp">
                  <td colSpan={5}>
                    <p className="player-chirp">
                      <b>{chirp[0]}</b> {chirp[1]}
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
              {goalieChirp ? (
                <tr className="player-table__chirp">
                  <td colSpan={shutouts ? 4 : 3}>
                    <p className="player-chirp">
                      <b>{goalieChirp[0]}</b> {goalieChirp[1]}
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
  const seasons = segment === "upcoming" ? [] : (data?.seasons ?? []);
  const pickedSeason = season || data?.season || seasons[0]?.id || "";
  // A team that left the list (or a new server) falls back to all.
  const picked = teams.some((entry) => entry.id === team) ? team : ALL;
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
          {segment === "upcoming" && data?.games.length ? (
            <Button onClick={() => setSkipping(true)}>Skip games</Button>
          ) : null}
        </div>
        {games.isPending ? (
          <PlayerLoading hero={false} />
        ) : games.isError ? (
          <Failure error={games.error} retry={() => void games.refetch()} />
        ) : segment === "upcoming" ? (
          <Upcoming data={games.data} />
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
