import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { lazy, useState } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest } from "../../brand";
import { SegmentTime } from "../../brand/segment";
import { DisciplineRecords } from "../../discipline";
import { MySignInMethods } from "../../my-sign-in";
import { playerPaths } from "../../routes";
import { zoneLabel } from "../../team/format";
import { Failure, RingImage } from "../../ui";
import { useWorkspace } from "../../workspace";
import { HoneLink } from "../hone/entry";
import { HoneMark } from "../hone/mark";
import {
  meQuery,
  type PlayerMe,
  type PlayerProfile,
  personQuery,
  type Read,
} from "./api";
import { PlayerApp } from "./app";
import { Claims, PlayerTeams } from "./claims";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import {
  clubsOf,
  ProfileIdentity,
  type ProfileTarget,
  played,
} from "./profile-identity";
import { RegisterDialog } from "./register";
import {
  ANSWER_WORDS,
  clock,
  dateShort,
  dayKey,
  opponentTeam,
  ownTeam,
  PlayerEmpty,
  PlayerLoading,
  playerSearch,
  plural,
  profileTeams,
  useProfileWrite,
  WaitlistLine,
} from "./shared";

type Person = PlayerMe | PlayerProfile;
type Clubs = ReturnType<typeof clubsOf>;

function LastGames({ person, clubs }: { person: Person; clubs: Clubs }) {
  const zone = person.timeZone ?? DEFAULT_TIMEZONE;
  if (!person.lastGames.length) return null;
  return (
    <section className="profile-games profile-panel">
      <h2>Last games</h2>
      <ol className="profile-list" aria-label="Last games">
        {person.lastGames.map((game) => {
          const club =
            clubs.length > 1
              ? clubs.find((team) => team.id === game.teamId)
              : null;
          return (
            <li key={game.gameId}>
              <GameDetailsLink
                className="profile-last"
                origin="profile"
                gameId={game.gameId}
              >
                <Crest
                  team={{
                    name: game.opponent,
                    logoUrl: game.opponentLogo,
                    colour: game.opponentColor,
                  }}
                  size={32}
                  decorative
                />
                <span className="profile-last__vs">
                  <b>{game.opponent}</b>
                  <span>
                    {club && `${club.name} · `}
                    <time
                      dateTime={new Date(game.startsAt * 1000).toISOString()}
                    >
                      {dateShort(game.startsAt, zone)}
                    </time>
                  </span>
                </span>
                <span className="profile-last__score">
                  {game.score && <b>{game.score}</b>}
                  <span>
                    {game.goalie
                      ? plural(game.saves, "save")
                      : game.points
                        ? plural(game.points, "point")
                        : "No points"}
                  </span>
                </span>
                <ChevronRight aria-hidden size={18} />
              </GameDetailsLink>
              {gamePlaceLink({ id: game.gameId, rink: game.rink }, "profile")}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function NextGame({
  person,
  mine,
  multiple,
}: ProfileTarget & { multiple: boolean }) {
  const game = mine ? person.nextGame : person.nextTogether?.game;
  if (!game) return null;
  const answer = mine ? game.mine?.status : person.nextTogether?.answer;
  const practice = game.kind === "practice";
  const subject = practice ? "practice" : "game";
  const theirTeam = opponentTeam(game);
  const when = new Date(game.startsAt * 1000).toISOString();
  const zone = game.timeZone ?? DEFAULT_TIMEZONE;
  const showClub = multiple || practice;
  return (
    <section
      className="profile-next profile-panel"
      aria-label={`Next ${subject}`}
    >
      <div className="profile-section-head">
        <h2>
          Next {subject}
          {mine ? null : " together"}
        </h2>
        <GameDetailsLink
          className="profile-link"
          origin="profile"
          gameId={game.id}
        >
          Open <span className={mine ? undefined : "sr-only"}>{subject}</span>
          <ArrowUpRight aria-hidden size={16} />
        </GameDetailsLink>
      </div>
      <div className="profile-nx">
        <div className="profile-when">
          <time dateTime={when}>
            {dateShort(game.startsAt, zone)} ·{" "}
            {zoneLabel(zone, dayKey(game.startsAt, zone))}
          </time>
          <SegmentTime
            size="compact"
            time={clock(game.startsAt, zone)}
            dateTime={when}
          />
        </div>
        <div className="profile-match">
          {showClub && (
            <b>
              <Crest
                team={ownTeam(game)}
                size={practice ? 32 : 22}
                decorative
              />
              {game.teamName}
            </b>
          )}
          {!practice && (
            <b>
              <Crest team={theirTeam} size={multiple ? 22 : 32} decorative />
              vs {theirTeam.name}
            </b>
          )}
          {game.place && (
            <span>{gamePlaceLink(game, "profile") ?? game.place}</span>
          )}
        </div>
        <div className="profile-answer">
          <span>{mine ? "My answer" : person.name}</span>
          {mine && game.reconfirm ? (
            <b>Confirm again</b>
          ) : mine && game.waitlist ? (
            <WaitlistLine row={game} />
          ) : (
            <b>{answer ? ANSWER_WORDS[answer] : "No answer"}</b>
          )}
        </div>
      </div>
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
  const stats = lines.some((entry) => played(entry.line));
  if (!stats && !of && !games && !noShows && !pim) return null;
  return (
    <section className="profile-record-panel profile-panel">
      <h2>Record</h2>
      <dl className="profile-list profile-record">
        {!!of && (
          <div className="profile-line">
            <dt>Answered</dt>
            <dd>
              {answered} of {of}
            </dd>
          </div>
        )}
        {(!!games || !!noShows) && (
          <div className="profile-line">
            <dt>No-shows</dt>
            <dd>
              {noShows} of {games}
            </dd>
          </div>
        )}
        {(stats || !!pim) && (
          <div className="profile-line">
            <dt>Penalty minutes</dt>
            <dd>{pim}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function Skates({ person }: { person: PlayerMe }) {
  const scope = useWorkspace();
  const { preferred, current } = person.skates ?? {};
  if (!moduleOn(scope, "sharpening")) return null;
  if (!preferred && !current)
    return (
      <Link
        to={playerPaths.sharpening}
        search={playerSearch(scope.guild)}
        className="profile-link"
      >
        Sharpening
        <ArrowUpRight aria-hidden size={16} />
      </Link>
    );
  const ring = (label: string) => {
    const id = person.registration.hollows.find(
      (entry) => entry.label === label,
    )?.id;
    const selected = HOLLOW_CATALOG.find((hollow) => hollow.id === id);
    return (
      <dd>
        {selected && <RingImage ring={selected} size={30} />}
        {label}
      </dd>
    );
  };
  const same = current && current === preferred;
  return (
    <section className="profile-skates profile-panel">
      <div className="profile-section-head">
        <h2>My skates</h2>
        <Link
          to={playerPaths.sharpening}
          search={playerSearch(scope.guild)}
          className="profile-link"
        >
          Sharpening
          <ArrowUpRight aria-hidden size={16} />
        </Link>
      </div>
      <dl>
        {current && (
          <div>
            <dt>{same ? "On skates & preferred" : "On skates"}</dt>
            {ring(current)}
          </div>
        )}
        {preferred && !same && (
          <div>
            <dt>Preferred hollow</dt>
            {ring(preferred)}
          </div>
        )}
      </dl>
    </section>
  );
}

function Discipline({ person }: { person: Read<PlayerMe> }) {
  const { busy, write } = useProfileWrite();
  return (
    <DisciplineRecords
      person={person}
      busy={busy !== null}
      displayTime={(startsAt, zone) =>
        [dateShort(startsAt, zone), clock(startsAt, zone)].join(" ")
      }
      save={async ({ id, version }) => {
        const outcome = await write(
          id,
          "appeal",
          { id, expectedVersion: version },
          {
            waitForRead: true,
            saysChanged: true,
            inlineFailure: true,
            recheck: true,
          },
        );
        if (!outcome.ok) throw new Error(outcome.message);
      }}
    />
  );
}

function Body(props: ProfileTarget) {
  const { guild } = useWorkspace();
  const { person, mine } = props;
  const self = mine ? person : null;
  const clubs = clubsOf(props);
  const teams = self ? profileTeams(self) : [];
  const custom = self?.registration.customTeam;
  const extraTeam =
    custom &&
    !!teams.length &&
    !teams.some((team) => team.name.toLowerCase() === custom.toLowerCase());
  const showTeams =
    self &&
    (self.accessAsks.length > 0 ||
      extraTeam ||
      teams.length > 2 ||
      (teams.length > 1 && teams.some((team) => team.role)));
  const noGames =
    !person.stats.some((entry) => played(entry.line)) &&
    !person.lastGames.length;
  const multiple = clubs.length > 1;
  return (
    <div className="profile">
      <ProfileIdentity {...props} clubs={clubs} />
      {person.personId && (
        <div className="profile-width">
          <div className="profile-columns">
            <div className="profile-activity">
              {self && <Claims person={self} />}
              <NextGame {...props} multiple={multiple} />
              {noGames && (self?.registered || (!self && !multiple)) && (
                <section className="profile-empty profile-panel">
                  <h2>Games</h2>
                  <PlayerEmpty
                    action={
                      self ? (
                        <Link
                          to={
                            self.teams.length
                              ? playerPaths.games
                              : playerPaths.schedule
                          }
                          search={playerSearch(guild)}
                          className="button button--secondary"
                        >
                          {self.teams.length
                            ? "Upcoming games"
                            : "View calendar"}
                        </Link>
                      ) : undefined
                    }
                  >
                    No games played yet.
                  </PlayerEmpty>
                </section>
              )}
              <LastGames person={person} clubs={clubs} />
            </div>
            {self && (
              <aside className="profile-details" aria-label="Player details">
                {showTeams && (
                  <PlayerTeams
                    teams={teams}
                    person={self}
                    customTeam={extraTeam ? custom : undefined}
                  />
                )}
                {self.teams.map((team) => (
                  <HoneLink
                    key={team.id}
                    team={team.id}
                    section="hub"
                    className="profile-link"
                  >
                    {team.hone === "plus" ? (
                      <>
                        <HoneMark plus />
                        Personal coaching
                      </>
                    ) : (
                      "Training"
                    )}
                    {self.teams.length > 1 && ` · ${team.name}`}
                    <ArrowUpRight aria-hidden size={16} />
                  </HoneLink>
                ))}
                <Skates person={self} />
                <Record person={self} />
                <Discipline person={self} />
                <MySignInMethods />
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Mine() {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  if (me.isPending || me.isError)
    return (
      <div className="app-content">
        <h1>{MY_PROFILE}</h1>
        {me.isPending ? (
          <PlayerLoading />
        ) : (
          <Failure error={me.error} retry={() => void me.refetch()} />
        )}
      </div>
    );
  return <MineReady key={me.data.personId} person={me.data} />;
}

function MineReady({ person }: { person: Read<PlayerMe> }) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Body mine person={person} onEdit={() => setEditing(true)} />
      {editing && (
        <RegisterDialog me={person} onClose={() => setEditing(false)} />
      )}
    </>
  );
}

function Theirs({ id }: { id: string }) {
  const { guild } = useWorkspace();
  const person = useQuery(personQuery(guild, id));
  if (person.isPending || person.isError)
    return (
      <div className="app-content">
        <h1>Player</h1>
        {person.isPending ? (
          <PlayerLoading />
        ) : (
          <Failure error={person.error} retry={() => void person.refetch()} />
        )}
      </div>
    );
  return <Body key={person.data.personId} person={person.data} mine={false} />;
}

const PersonalProfile = lazy(async () => ({
  default: (await import("../../people")).PlayerProfile,
}));
export function ProfilePage() {
  const teamOn = moduleOn(useWorkspace(), "team");
  const { personId } = useParams({ strict: false }) as { personId?: string };
  return (
    <PlayerApp
      title={teamOn && personId ? "Player" : MY_PROFILE}
      customHeading
      fullBleed={teamOn}
    >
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
