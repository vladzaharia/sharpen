import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { Pencil, Settings } from "lucide-react";
import { lazy, useEffect, useRef, useState } from "react";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealBy,
  appealDeadlinePassed,
  appealSent,
  gamesLeft,
  inTwelveMonths,
  MAJORS,
  matchupName,
  POSITION_NAMES,
  THREE_PENALTY_GAMES,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { Crest, countRoll, IceSheet, JerseyDisc } from "../../brand";
import { playerPaths } from "../../routes";
import { dateLabel } from "../../team/format";
import { Button, ConfirmDialog, Failure, Panel } from "../../ui";
import { useWorkspace } from "../../workspace";
import {
  meQuery,
  type PlayerMe,
  type PlayerProfile,
  personQuery,
  type StatsLine,
} from "./api";
import { PlayerApp } from "./app";
import { Claims, PlayerTeams } from "./claims";
import { GameDetailsLink } from "./game-link";
import { RegisterDialog } from "./register";
import {
  ANSWER_WORDS,
  clock,
  dateShort,
  opponentTeam,
  ownTeam,
  PlayerEmpty,
  PlayerLoading,
  playerSearch,
  plural,
  profileTeams,
  useWrite,
  WaitlistLine,
} from "./shared";

/** Older payloads carry no zone; the app's default zone stands in. */
const ZONE = "America/Los_Angeles";

type Person = PlayerMe | PlayerProfile;
type Last = PlayerProfile["lastGames"][number];

const total = (lines: StatsLine[]): StatsLine => {
  const sum = (pick: (line: StatsLine) => number) =>
    lines.reduce((all, line) => all + pick(line), 0);
  const saves = sum((line) => line.saves);
  const shotsAgainst = sum((line) => line.shotsAgainst);
  return {
    games: sum((line) => line.games),
    goals: sum((line) => line.goals),
    assists: sum((line) => line.assists),
    points: sum((line) => line.points),
    goalieGames: sum((line) => line.goalieGames),
    saves,
    shotsAgainst,
    goalsAgainst: sum((line) => line.goalsAgainst),
    savePct:
      lines.length === 1
        ? (lines[0]?.savePct ?? null)
        : shotsAgainst
          ? (saves / shotsAgainst).toFixed(3).replace(/^0/, "")
          : null,
    shutouts: sum((line) => line.shutouts),
  };
};

const played = (line: StatsLine) => line.games > 0 || line.goalieGames > 0;
const inGoal = (person: Person, line: StatsLine) =>
  person.kind === "goalie" ||
  (person.kind === null &&
    line.goalieGames > 0 &&
    line.goalieGames >= line.games);

/** A number that rolls up to its value once; a value that is not a whole number just shows. */
function Stat({
  value,
  label,
  lit,
}: {
  value: string;
  label: string;
  lit?: boolean;
}) {
  const node = useRef<HTMLElement>(null);
  const before = useRef(0);
  useEffect(() => {
    const element = node.current;
    if (!element) return;
    if (/^\d+$/.test(value)) {
      const to = Number(value);
      const cancel = countRoll(element, to, before.current);
      before.current = to;
      return cancel;
    }
    element.textContent = value;
  }, [value]);
  return (
    <div className="profile-stat">
      <b
        ref={node}
        className={`profile-stamp${lit ? " profile-stat--lit" : ""}`}
        aria-hidden
      >
        {value}
      </b>
      <span aria-hidden>{label}</span>
      <span className="sr-only">{`${value} ${label}`}</span>
    </div>
  );
}

function Stats({ person, line }: { person: Person; line: StatsLine }) {
  const goalie = inGoal(person, line);
  return (
    <div className="profile-stats">
      {goalie ? (
        <>
          <Stat value={String(line.goalieGames)} label="Games in goal" />
          <Stat value={line.savePct ?? "–"} label="Save %" />
          <Stat value={String(line.shutouts)} label="Shutouts" lit />
        </>
      ) : (
        <>
          <Stat value={String(line.games)} label="Games" />
          <Stat value={String(line.goals)} label="Goals" />
          <Stat value={String(line.assists)} label="Assists" />
          <Stat value={String(line.points)} label="Points" lit />
        </>
      )}
    </div>
  );
}

const compact = (person: Person, line: StatsLine) =>
  inGoal(person, line)
    ? `${line.goalieGames} in goal · ${line.savePct ?? "–"} · ${plural(line.shutouts, "shutout")}`
    : `${plural(line.games, "game")} · ${plural(line.goals, "goal")} · ${plural(line.assists, "assist")} · ${plural(line.points, "point")}`;

function Season({ person, teams }: { person: Person; teams: Person["stats"] }) {
  const line = total(teams.map((entry) => entry.line));
  return (
    <>
      <IceSheet className="profile-season">
        <h2 className="profile-season__title">Season</h2>
        <Stats person={person} line={line} />
      </IceSheet>
      {teams.length > 1 ? (
        <Panel title="By team" className="profile-panel">
          <ul className="profile-list">
            {teams.map((entry) => (
              <li key={entry.teamId} className="profile-line">
                <b>{entry.teamName}</b>
                <span>{compact(person, entry.line)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}

function LastGames({ person }: { person: Person }) {
  const zone = person.timeZone ?? ZONE;
  if (!person.lastGames.length) return null;
  return (
    <Panel title="Last games" className="profile-panel">
      <ol className="profile-list" aria-label="Last games">
        {person.lastGames.map((game: Last) => (
          <li key={game.gameId}>
            <GameDetailsLink
              className="profile-last"
              origin="profile"
              gameId={game.gameId}
            >
              <b className="profile-last__vs">
                <Crest
                  team={{
                    name: game.opponent,
                    logoUrl: game.opponentLogo,
                    colour: game.opponentColor,
                  }}
                  size={22}
                  decorative
                />
                vs {game.opponent}
              </b>
              <span className="profile-last__score">
                {game.score && <b>{game.score}</b>}
                {game.goalie
                  ? plural(game.saves, "save")
                  : game.points
                    ? plural(game.points, "point")
                    : "No points"}
              </span>
              <time dateTime={new Date(game.startsAt * 1000).toISOString()}>
                {dateShort(game.startsAt, zone)}
              </time>
            </GameDetailsLink>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function NextTogether({
  next,
  mine,
}: {
  next: NonNullable<PlayerProfile["nextTogether"]>;
  mine: boolean;
}) {
  const { game, answer } = next;
  return (
    <section className="profile-next" aria-label="Next game">
      <h2 className="profile-h">Next game</h2>
      <GameDetailsLink className="profile-nx" origin="profile" gameId={game.id}>
        <span className="profile-nx__pair">
          <Crest team={ownTeam(game)} size={22} decorative />
          {game.kind !== "practice" && (
            <Crest team={opponentTeam(game)} size={22} decorative />
          )}
        </span>
        <span className="profile-nx__when">
          <b>
            {dateShort(game.startsAt, game.timeZone)} ·{" "}
            {clock(game.startsAt, game.timeZone)}
          </b>
          <span>
            {matchupName(game.teamName, game)}
            {game.place ? ` · ${game.place}` : ""}
          </span>
        </span>
        {mine && game.waitlist ? (
          <WaitlistLine row={game} />
        ) : (
          <b>{answer ? ANSWER_WORDS[answer] : "No answer"}</b>
        )}
      </GameDetailsLink>
    </section>
  );
}

function Record({ person }: { person: PlayerMe }) {
  const lines = person.stats;
  const answered = lines.reduce(
    (n, entry) => n + entry.reliability.answered,
    0,
  );
  const of = lines.reduce((n, entry) => n + entry.reliability.of, 0);
  const noShows = lines.reduce((n, entry) => n + entry.reliability.noShows, 0);
  const games = lines.reduce((n, entry) => n + entry.reliability.played, 0);
  const pim = lines.reduce((n, entry) => n + entry.line.pim, 0);
  if (!lines.some((entry) => played(entry.line)) && !of) return null;
  return (
    <Panel title="Record" className="profile-panel">
      <dl className="profile-list profile-record">
        <div className="profile-line">
          <dt>Penalty minutes</dt>
          <dd>{pim}</dd>
        </div>
        {of ? (
          <>
            <div className="profile-line">
              <dt>Answered</dt>
              <dd>
                {answered} of {of}
              </dd>
            </div>
            <div className="profile-line">
              <dt>No-shows</dt>
              <dd>
                {noShows} of {games}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
    </Panel>
  );
}

/** My own suspensions, the next game one covers and the 12-month counts; the page leaves it out when the server sends nothing. */
function Discipline({ person }: { person: PlayerMe }) {
  const { isBusy, write } = useWrite();
  const [recording, setRecording] = useState<string | null>(null);
  const found = person.discipline;
  if (!found) return null;
  const zone = person.timeZone ?? ZONE;
  const { suspensions, next, threePenalty, majors } = found;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(
    new Date(),
  );
  const recorded = suspensions.find((row) => row.id === recording);
  return (
    <Panel title="Discipline" className="profile-panel">
      <ul className="profile-list profile-discipline">
        {suspensions.map((row) => (
          <li key={row.id} className="profile-line">
            <b>
              {gamesLeft(row.left)}
              {row.teamName ? ` · ${row.teamName}` : ""}
            </b>
            {row.appealable ? (
              row.appealSentOn ? (
                <span>{appealSent(dateLabel(row.appealSentOn))}</span>
              ) : (
                <span className="profile-appeal">
                  {row.appealDeadline ? (
                    row.appealDeadline < today ? (
                      <span className="profile-appeal__passed">
                        {appealDeadlinePassed(dateLabel(row.appealDeadline))}
                      </span>
                    ) : (
                      <span>{appealBy(dateLabel(row.appealDeadline))}</span>
                    )
                  ) : null}
                  <Button
                    disabled={isBusy(row.id)}
                    onClick={() => setRecording(row.id)}
                  >
                    {APPEAL_RECORD}
                  </Button>
                </span>
              )
            ) : null}
          </li>
        ))}
        {next ? (
          <li className="profile-line">
            <b>
              {next.teamName} vs {next.opponent}
            </b>
            <span>
              {dateShort(next.startsAt, zone)} {clock(next.startsAt, zone)}
            </span>
          </li>
        ) : null}
        <li className="profile-line">
          <span className="profile-discipline__label">
            {inTwelveMonths(THREE_PENALTY_GAMES)}
          </span>
          <b>{threePenalty}</b>
        </li>
        <li className="profile-line">
          <span className="profile-discipline__label">
            {inTwelveMonths(MAJORS)}
          </span>
          <b>{majors}</b>
        </li>
      </ul>
      {recorded ? (
        <ConfirmDialog
          title={APPEAL_RECORD}
          confirm={APPEAL_RECORD_CONFIRM}
          onClose={() => setRecording(null)}
          onConfirm={() => {
            setRecording(null);
            void write(recorded.id, "appeal", {
              id: recorded.id,
              expectedVersion: recorded.version,
            });
          }}
        >
          <p>{gamesLeft(recorded.left)}</p>
        </ConfirmDialog>
      ) : null}
    </Panel>
  );
}

function Header({
  person,
  mine,
  onEdit,
}: {
  person: Person;
  mine: boolean;
  onEdit?: () => void;
}) {
  const { guild } = useWorkspace();
  const position =
    person.kind === "goalie"
      ? POSITION_NAMES.G
      : person.positions.map((key) => POSITION_NAMES[key]).join(", ") ||
        (person.kind === "skater" ? "Skater" : "");
  return (
    <header className="profile-head">
      <div className="profile-who">
        {person.numeral ? (
          <JerseyDisc
            number={person.numeral}
            size={48}
            variant={mine ? "me" : "default"}
          />
        ) : null}
        <div className="profile-name">
          <h1>{person.name}</h1>
          {position ? <p>{position}</p> : null}
        </div>
      </div>
      {mine ? (
        <div className="player-actions">
          {onEdit ? (
            <Button variant="ink" onClick={onEdit}>
              <Pencil aria-hidden size={16} />
              Edit
            </Button>
          ) : null}
          <Link
            to={playerPaths.settings}
            search={playerSearch(guild)}
            className="button button--secondary profile-settings"
          >
            <Settings aria-hidden size={16} />
            Settings
          </Link>
        </div>
      ) : null}
    </header>
  );
}

function ProfileDetails({
  person,
  self,
}: {
  person: Person;
  self: PlayerMe | null;
}) {
  const teams: Person["teams"] = self ? profileTeams(self) : person.teams;
  const customTeam = self?.registration.customTeam;
  const extraTeam =
    !!customTeam &&
    !teams.some((team) => team.name.toLowerCase() === customTeam.toLowerCase());
  const skates = self?.skates;
  const hasSkates = skates?.preferred || skates?.current;
  if (!teams.length && !extraTeam && !hasSkates) return null;
  return (
    <aside className="profile-details" aria-label="Player details">
      <PlayerTeams
        teams={teams}
        person={self}
        customTeam={extraTeam ? customTeam : undefined}
      />
      {hasSkates ? (
        <section>
          <h2 className="profile-h">My skates</h2>
          <dl className="profile-details__list">
            {skates.current ? (
              <div className="profile-skate">
                <dt>On skates</dt>
                <dd>{skates.current}</dd>
              </div>
            ) : null}
            {skates.preferred ? (
              <div className="profile-skate">
                <dt>Preferred hollow</dt>
                <dd>{skates.preferred}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      ) : null}
    </aside>
  );
}

function Body(
  props:
    | { person: PlayerMe; mine: true; onEdit?: () => void }
    | { person: PlayerProfile; mine: false },
) {
  const { guild } = useWorkspace();
  const { person, mine } = props;
  const self = props.mine ? props.person : null;
  const next =
    "nextTogether" in person
      ? person.nextTogether
      : person.nextGame
        ? {
            game: person.nextGame,
            answer: person.nextGame.mine?.status ?? null,
          }
        : null;
  const stats = person.stats.filter((team) => played(team.line));
  return (
    <div className="profile">
      <Header
        person={person}
        mine={mine}
        onEdit={props.mine ? props.onEdit : undefined}
      />
      <div className="player-columns profile-columns">
        <div className="profile-summary">
          {self ? <Claims person={self} /> : null}
          <ProfileDetails person={person} self={self} />
          {self ? <Record person={self} /> : null}
          {self ? <Discipline person={self} /> : null}
        </div>
        <div className="profile__activity">
          {next ? <NextTogether next={next} mine={mine} /> : null}
          {stats.length ? <Season person={person} teams={stats} /> : null}
          <LastGames person={person} />
          {!stats.length && !person.lastGames.length ? (
            <section className="profile-games">
              <h2 className="profile-h">Games</h2>
              <PlayerEmpty
                action={
                  self?.registered && !next ? (
                    <Link
                      className="button button--secondary"
                      to={
                        self.teams.length
                          ? playerPaths.games
                          : playerPaths.schedule
                      }
                      search={playerSearch(guild)}
                    >
                      {self.teams.length ? "Upcoming games" : "View calendar"}
                    </Link>
                  ) : undefined
                }
              >
                No games played yet.
              </PlayerEmpty>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Mine() {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  const [editing, setEditing] = useState(false);
  if (me.isPending)
    return (
      <>
        <h1>Profile</h1>
        <PlayerLoading />
      </>
    );
  if (me.isError)
    return (
      <>
        <h1>Profile</h1>
        <Failure error={me.error} retry={() => void me.refetch()} />
      </>
    );
  const data = me.data;
  return (
    <>
      {!data.personId && <h1>Profile</h1>}
      {data.registered ? null : (
        <PlayerEmpty
          action={
            <Button variant="primary" onClick={() => setEditing(true)}>
              Register
            </Button>
          }
        >
          You’re not registered yet.
        </PlayerEmpty>
      )}
      {data.personId ? (
        <Body
          person={data}
          mine
          onEdit={data.registered ? () => setEditing(true) : undefined}
        />
      ) : null}
      {editing ? (
        <RegisterDialog me={data} onClose={() => setEditing(false)} />
      ) : null}
    </>
  );
}

function Theirs({ id }: { id: string }) {
  const { guild } = useWorkspace();
  const person = useQuery(personQuery(guild, id));
  return person.isPending ? (
    <>
      <h1>Player</h1>
      <PlayerLoading />
    </>
  ) : person.isError ? (
    <>
      <h1>Player</h1>
      <Failure error={person.error} retry={() => void person.refetch()} />
    </>
  ) : (
    <Body person={person.data} mine={false} />
  );
}

const PersonalProfile = lazy(async () => ({
  default: (await import("../../people")).PlayerProfile,
}));
export function ProfilePage() {
  const teamOn = moduleOn(useWorkspace(), "team");
  const { personId } = useParams({ strict: false }) as { personId?: string };
  return (
    <PlayerApp title={personId ? "Player" : "Profile"} customHeading>
      {!teamOn ? (
        <PersonalProfile selfOnly memberApp />
      ) : personId ? (
        <Theirs id={personId} />
      ) : (
        <Mine />
      )}
    </PlayerApp>
  );
}
