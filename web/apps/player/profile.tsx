import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { Pencil, Settings } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealBy,
  appealDeadlinePassed,
  appealSent,
  gamesLeft,
  inTwelveMonths,
  MAJORS,
  POSITION_NAMES,
  THREE_PENALTY_GAMES,
} from "../../../src/copy";
import { Crest, countRoll, IceSheet, JerseyDisc } from "../../brand";
import { playerPaths } from "../../routes";
import { dateLabel } from "../../team/format";
import { Button, ConfirmDialog, Empty, Failure, Panel } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  meQuery,
  type PlayerMe,
  type PlayerProfile,
  personQuery,
  type StatsLine,
} from "./api";
import { PlayerApp } from "./app";
import { Claims } from "./claims";
import { RegisterDialog } from "./register";
import {
  ANSWER_WORDS,
  clock,
  dateShort,
  opponentTeam,
  ownTeam,
  PlayerEmpty,
  PlayerLoading,
  plural,
  profileTeams,
  useWrite,
} from "./shared";
import "./css/profile.css";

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
  at,
}: {
  value: string;
  label: string;
  lit?: boolean;
  at: number;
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
        style={{ "--at": `${at}s` } as CSSProperties}
        aria-hidden
      />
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
          <Stat
            value={String(line.goalieGames)}
            label="Games in goal"
            at={0.1}
          />
          <Stat value={line.savePct ?? "–"} label="Save %" at={0.18} />
          <Stat value={String(line.shutouts)} label="Shutouts" at={0.26} lit />
        </>
      ) : (
        <>
          <Stat value={String(line.games)} label="Games" at={0.1} />
          <Stat value={String(line.goals)} label="Goals" at={0.18} />
          <Stat value={String(line.assists)} label="Assists" at={0.26} />
          <Stat value={String(line.points)} label="Points" at={0.34} lit />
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
  const { guild } = useWorkspace();
  const zone = person.timeZone ?? ZONE;
  if (!person.lastGames.length) return null;
  return (
    <Panel title="Last games" className="profile-panel">
      <ol className="profile-list" aria-label="Last games">
        {person.lastGames.map((game: Last) => (
          <li key={game.gameId}>
            <Link
              className="profile-last"
              to={playerPaths.game}
              params={{ gameId: game.gameId }}
              search={scopedSearch({}, guild)}
            >
              <b className="profile-last__vs">
                <Crest
                  team={{ name: game.opponent, logoUrl: game.opponentLogo }}
                  size={22}
                  decorative
                />
                vs {game.opponent}
              </b>
              <span>
                {game.score ? `${game.score} · ` : ""}
                {game.goalie
                  ? plural(game.saves, "save")
                  : game.points
                    ? plural(game.points, "point")
                    : "No points"}
              </span>
              <time>{dateShort(game.startsAt, zone)}</time>
            </Link>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function NextTogether({
  next,
}: {
  next: NonNullable<PlayerProfile["nextTogether"]>;
}) {
  const { guild } = useWorkspace();
  const { game, answer } = next;
  return (
    <section className="profile-next" aria-label="Next game">
      <h2 className="profile-h">Next game</h2>
      <Link
        className="profile-nx"
        to={playerPaths.game}
        params={{ gameId: game.id }}
        search={scopedSearch({}, guild)}
      >
        <span className="profile-nx__pair">
          <Crest team={ownTeam(game)} size={22} decorative />
          <Crest team={opponentTeam(game)} size={22} decorative />
        </span>
        <span className="profile-nx__when">
          <b>
            {dateShort(game.startsAt, game.timeZone)} ·{" "}
            {clock(game.startsAt, game.timeZone)}
          </b>
          <span>
            {game.opponent}
            {game.place ? ` · ${game.place}` : ""}
          </span>
        </span>
        <b>{answer ? ANSWER_WORDS[answer] : "No answer"}</b>
      </Link>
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
          <h2>{person.name}</h2>
          {position ? <p>{position}</p> : null}
        </div>
      </div>
      {mine ? (
        <div className="profile-actions">
          {onEdit ? (
            <Button onClick={onEdit}>
              <Pencil aria-hidden size={16} />
              Edit
            </Button>
          ) : null}
          <Link
            to={playerPaths.settings}
            search={scopedSearch({}, guild)}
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
      {teams.length || extraTeam ? (
        <section>
          <h2 className="profile-h">Teams</h2>
          <ul className="profile-details__list">
            {teams.map((team) => {
              const role =
                "role" in team && team.role === "captain"
                  ? "Captain"
                  : "role" in team && team.role === "alternate"
                    ? "Alternate"
                    : null;
              const numeral =
                "numeral" in team && team.numeral !== person.numeral
                  ? team.numeral
                  : null;
              const facts = [role, numeral ? `#${numeral}` : null]
                .filter(Boolean)
                .join(" · ");
              return (
                <li className="profile-team" key={team.id}>
                  <Crest
                    team={{
                      name: team.name,
                      logoUrl:
                        "logo" in team && typeof team.logo === "string"
                          ? team.logo
                          : null,
                    }}
                    size={32}
                    decorative
                  />
                  <div>
                    <b>{team.name}</b>
                    {facts ? (
                      <p className="profile-teams__role">{facts}</p>
                    ) : null}
                  </div>
                </li>
              );
            })}
            {extraTeam ? (
              <li className="profile-team">
                <Crest team={{ name: customTeam }} size={32} decorative />
                <b>{customTeam}</b>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}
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
      <div className="profile__columns">
        <ProfileDetails person={person} self={self} />
        <div className="profile__activity">
          {self ? <Claims person={self} /> : null}
          {next ? <NextTogether next={next} /> : null}
          {stats.length ? <Season person={person} teams={stats} /> : null}
          <LastGames person={person} />
          {!stats.length && !person.lastGames.length ? (
            <section>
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
                      search={scopedSearch({}, guild)}
                    >
                      {self.teams.length ? "Upcoming games" : "View schedule"}
                    </Link>
                  ) : undefined
                }
              >
                No games played yet.
              </PlayerEmpty>
            </section>
          ) : null}
          {self ? <Record person={self} /> : null}
          {self ? <Discipline person={self} /> : null}
        </div>
      </div>
    </div>
  );
}

function Mine() {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  const [editing, setEditing] = useState(false);
  if (me.isPending) return <PlayerLoading />;
  if (me.isError)
    return <Failure error={me.error} retry={() => void me.refetch()} />;
  const data = me.data;
  return (
    <>
      {data.registered ? null : (
        <Empty
          action={
            <Button variant="primary" onClick={() => setEditing(true)}>
              Register
            </Button>
          }
        >
          You’re not registered yet.
        </Empty>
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
    <PlayerLoading />
  ) : person.isError ? (
    <Failure error={person.error} retry={() => void person.refetch()} />
  ) : (
    <Body person={person.data} mine={false} />
  );
}

export function ProfilePage() {
  const { personId } = useParams({ strict: false }) as { personId?: string };
  return (
    <PlayerApp title={personId ? "Player" : "Profile"}>
      {personId ? <Theirs id={personId} /> : <Mine />}
    </PlayerApp>
  );
}
