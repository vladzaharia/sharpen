import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, Share2, SquarePen } from "lucide-react";
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { Button, Failure, Sweater } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintColors, paintProps } from "../../../packages/ui/src/paint";
import { MY_SEASON } from "../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError } from "../../client";
import {
  Art,
  Foot,
  Scrub,
  ScrubWaits,
  Sums,
  TurnButton,
  useTurn,
} from "../../parts/season/card";
import { FilmSeason } from "../../parts/season/film";
import { bestAt, figureOf } from "../../parts/season/log";
import { type Look, lookOf } from "../../parts/season/look";
import { SeasonNone } from "../../parts/season/season-none";
import { CardWaits } from "../../parts/season/waits";
import { playerPaths } from "../../routes";
import { Failed, useFailedPaint, useNoSignal } from "../../shell/failed";
import { meQuery, type PlayerMe, type Read } from "./api";
import { usePlayerIdentity } from "./identity";
import { dayWord } from "./next/words";
import { ALL_TEAMS } from "./preferred-team";
import { SeasonBack } from "./season-back";
import { Beside } from "./season-beside";
import { SeasonFrame } from "./season-frame";
import {
  SeasonGoalsLink,
  SeasonGoalsPage,
  useSeasonGoals,
} from "./season-goals";
import { type MySeason, useMySeason, useSeasonPlace } from "./season-read";
import { ShareSeason } from "./season-share";
import { PickTask, RecordTask } from "./season-tasks";
import { TeamFailed, TeamRail, TeamWaits, useMates } from "./season-team";
import { clubSearch, useNow } from "./shared";
import { SuspendedStrip, useSuspension } from "./suspension";

const refused = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404].includes(error.status);

export function SeasonPage() {
  const { guild, view } = useSeasonPlace();
  const me = useQuery(meQuery(guild));
  const lost = useFailedPaint();
  const team = usePlayerIdentity().ownTeam;
  if (me.data)
    return (
      <Ready
        key={me.data.personId}
        person={me.data}
        failed={me.isError ? () => void me.refetch() : undefined}
      />
    );
  const failed = me.isError || me.isPaused;
  const look = lookOf(team, true);
  return (
    <SeasonFrame
      of="me"
      title={MY_SEASON}
      view={view === "team" ? "team" : "me"}
      paint={failed ? lost : look.hero}
      waits={!failed}
    >
      {failed ? (
        // Without a signal the read waits rather than fails.
        <SeasonFailed error={me.error} retry={() => void me.refetch()} />
      ) : view === "team" ? (
        <TeamWaits team={team} />
      ) : (
        <CardWaits look={look} colors={look.dark} />
      )}
    </SeasonFrame>
  );
}

const SeasonFailed = (read: { error: unknown; retry: () => void }) => (
  <Failed under scene="unread" what="your season" {...read} />
);

const ShareButton = (props: { disabled?: boolean; onClick?: () => void }) => (
  <Button variant="primary" size="big" wide {...props}>
    <Share2 aria-hidden /> Share my card
  </Button>
);

type Task = "pick" | "record" | "share";

function Ready({
  person,
  failed,
}: {
  person: Read<PlayerMe>;
  failed?: () => void;
}) {
  const place = useSeasonPlace();
  const { guild } = place;
  const lost = useFailedPaint();
  const silent = useNoSignal();
  const season = useMySeason(person, place);
  const suspension = useSuspension(person);
  const navigate = useNavigate();
  const [task, setTask] = useState<Task | null>(null);
  const close = () => setTask(null);
  const { teams } = person;
  const team = teams.find(({ id }) => id === season.team) ?? teams[0];
  const inTeam = place.view === "team" && !!team;
  const inGoals = place.view === "goals" && !!team;
  // The card of all teams together has no goals of one of them.
  const goalsOf =
    inTeam || teams.length === 1 ? team?.id : (season.team ?? undefined);
  const older = inTeam ? undefined : season.season;
  const goals = useSeasonGoals(inGoals ? undefined : goalsOf, older);
  // Of one team, never of all of them together.
  const filmed = teams.find(({ id }) => id === goalsOf)?.hone === "plus";
  const mates = useMates(inTeam ? team.id : undefined);
  const look = lookOf(team, true);
  const { line, games } = season;
  // A person without a league record has no season, only a sweater to fill in.
  const fresh = !person.registered || !person.personId;
  const lone = !fresh && !teams.length && !line;
  // Somebody linked to a league player has a season before they register.
  const unread = !line && season.unread;
  const none = !person.personId || (!line && !season.waiting && !unread);
  const bare = inTeam
    ? !!mates.read.data && !mates.read.isError && !mates.mates.length
    : none;
  const teamLost =
    inTeam && !goals.waiting && mates.read.isError && !mates.read.data;
  const several = teams.length > 1 || season.seasons.length > 1;
  const best = season.season ? undefined : games[bestAt(games)];
  const numeral =
    teams.find(({ id }) => id === season.team)?.numeral || person.numeral;
  const retry = failed ?? (season.error || unread ? season.retry : undefined);
  // Once drawn it stays drawn: another season fills only the place of the card.
  const [drawn, setDrawn] = useState(false);
  const quiet =
    !drawn &&
    !inTeam &&
    !inGoals &&
    !!person.personId &&
    // With Hone+ the same read says whether figures from film have a place.
    (((!line || filmed) && season.waiting) || goals.waiting);
  if (!drawn && !quiet) setDrawn(true);
  if (quiet)
    return (
      <SeasonFrame
        of="me"
        title={MY_SEASON}
        view="me"
        paint={retry ? lost : look.hero}
        waits={!retry}
      >
        {retry ? (
          <SeasonFailed error={null} retry={retry} />
        ) : (
          <CardWaits look={look} colors={look.dark} />
        )}
      </SeasonFrame>
    );
  const teamPicker = (
    choices: { id: string; name: string }[],
    view?: string,
  ) =>
    teams.length > 1
      ? {
          current: teams.find(({ id }) => id === season.team) ?? ALL_TEAMS,
          choices,
          select: (next: string) =>
            place.go(
              {
                ...(next !== ALL_TEAMS.id && { team: next }),
                ...(view && { view }),
              },
              true,
            ),
        }
      : undefined;
  if (inGoals)
    return (
      <SeasonGoalsPage
        key={team.id}
        team={team}
        paint={look.hero}
        person={person.personId ?? "me"}
        teamPicker={teamPicker(teams, "goals")}
      />
    );
  const beside = (
    <Beside
      person={person}
      suspension={suspension}
      best={best}
      onRecord={() => setTask("record")}
      film={
        filmed &&
        goalsOf && (
          <FilmSeason
            key={`${goalsOf}/${older}`}
            app="player"
            about="player"
            guild={guild}
            team={goalsOf}
            season={older}
            onFilm={season.onFilm}
          />
        )
      }
    />
  );
  return (
    <>
      <SeasonFrame
        of="me"
        title={MY_SEASON}
        view={inTeam ? "team" : "me"}
        paint={teamLost ? lost : bare ? "steel" : look.hero}
        dress={bare}
        picked={season.team ?? (inTeam ? team.id : undefined)}
        team={team}
        teamPicker={teamPicker(
          inTeam ? teams : [ALL_TEAMS, ...teams],
          inTeam ? "team" : undefined,
        )}
        beside={inTeam || none ? undefined : beside}
        under={none && !inTeam ? beside : undefined}
        line={
          inTeam ||
          (fresh && (!person.personId || !line)) ||
          lone ? undefined : (
            <>
              {several ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setTask("pick")}
                >
                  <span>{season.name ?? "Season"}</span>
                  <ChevronDown data-chevron aria-hidden />
                </button>
              ) : (
                <p>
                  <span>{season.name}</span>
                </p>
              )}
            </>
          )
        }
        action={
          !inTeam &&
          !season.season &&
          !((fresh && (!person.personId || !line)) || lone) && (
            <Link to={playerPaths.me} search={clubSearch(place.guild)}>
              <SquarePen aria-hidden />{" "}
              {person.registered ? "Edit" : "Register"}
            </Link>
          )
        }
      >
        {inTeam ? (
          bare ? (
            <SeasonNone team={team.name} lines={["No games", "yet"]}>
              <Link
                to={playerPaths.schedule}
                search={clubSearch(guild)}
                className={buttonClass({ variant: "primary" })}
              >
                Calendar
              </Link>
            </SeasonNone>
          ) : goals.waiting || (mates.read.isLoading && !mates.read.data) ? (
            <TeamWaits team={team} />
          ) : (
            <>
              <SeasonGoalsLink goals={goals.goals} team={team.id} over="team" />
              {teamLost ? (
                <TeamFailed read={mates.read} />
              ) : (
                <TeamRail team={team} mates={mates} />
              )}
            </>
          )
        ) : (
          <>
            {retry && !silent ? (
              <Failure what="your season" retry={retry} />
            ) : (
              <SuspendedStrip mine={suspension} />
            )}
            {none ? (
              <None
                person={person}
                look={look}
                season={season}
                lone={lone}
                fresh={fresh}
                team={
                  season.team || teams.length === 1 ? team?.name : undefined
                }
                onEdit={() =>
                  void navigate({
                    to: playerPaths.me,
                    search: clubSearch(place.guild),
                  })
                }
              />
            ) : line ? (
              <MyCard
                key={`${season.team}/${season.season}`}
                person={person}
                look={look}
                season={season}
                line={line}
                numeral={numeral}
                told={best?.id}
                onShare={() => setTask("share")}
                strip={
                  goalsOf && (
                    <SeasonGoalsLink
                      goals={goals.goals}
                      team={goalsOf}
                      season={older}
                      over="me"
                    />
                  )
                }
              />
            ) : unread ? (
              <div className="stride-season__stand" data-alone="">
                <Button
                  variant="primary"
                  size="big"
                  wide
                  onClick={() =>
                    place.go(season.team ? { team: season.team } : {}, true)
                  }
                >
                  This season
                </Button>
              </div>
            ) : null}
          </>
        )}
      </SeasonFrame>
      {suspension.dialog}
      {task === "record" && (
        <RecordTask person={person} suspension={suspension} onClose={close} />
      )}
      {task === "pick" && (
        <PickTask
          teams={teams}
          team={season.team}
          seasons={season.seasons}
          season={season.season}
          onClose={close}
          onPick={(picked) => place.go(picked, true)}
        />
      )}
      {task === "share" && line && person.personId && (
        <ShareSeason
          season={season.name}
          numeral={numeral}
          person={{ ...person, personId: person.personId }}
          team={team}
          line={line}
          games={games}
          goalie={season.goalie}
          onClose={close}
        />
      )}
    </>
  );
}

function MyCard({
  person,
  look,
  season: { games, goalie, waiting },
  line,
  numeral,
  told,
  strip,
  onShare,
}: {
  person: PlayerMe;
  look: Look;
  season: MySeason;
  line: NonNullable<MySeason["line"]>;
  numeral: string;
  /** The night in the side. */
  told?: string;
  /** Between the sweater and the sums. */
  strip?: ReactNode;
  onShare: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const { back, turning, turn } = useTurn(card);
  const flip = <TurnButton turn={() => void turn()} disabled={!games.length} />;
  const share = <ShareButton onClick={onShare} disabled={!person.personId} />;
  const { style, ...snow } = paintProps("snow");
  const best =
    typeof look.hero === "string"
      ? null
      : paintColors(look.hero.team, look.hero.second);
  return (
    <div
      ref={card}
      className="stride-season__card"
      data-turning={turning || undefined}
    >
      <div className="stride-season__card-side" data-side hidden={back}>
        <Art
          figure={figureOf(line, goalie)}
          person={{ name: person.name ?? "", numeral }}
          colors={look.dark}
        />
        {strip}
        <Foot look={look}>
          <Sums line={line} goalie={goalie} />
          {games.length ? (
            <Scrub
              key={games.length}
              games={games}
              goalie={goalie}
              played={line.games}
              told={told}
              origin="profile"
            />
          ) : (
            <ScrubWaits busy={waiting} />
          )}
          <div className="stride-season__card-do">
            {share}
            {flip}
          </div>
        </Foot>
      </div>
      <div
        className="stride-season__card-side"
        data-side
        data-back
        hidden={!back}
        {...snow}
        style={
          {
            ...style,
            ...(best && { "--best": best.paint, "--best-ink": best.ink }),
          } as CSSProperties
        }
      >
        {back && <SeasonBack games={games} line={line} goalie={goalie} />}
        <div className="stride-season__card-do">
          {share}
          {flip}
        </div>
      </div>
    </div>
  );
}

/** No numbers yet: the sweater, what holds, and the one thing to do about it. */
function None({
  person,
  look,
  season,
  lone,
  fresh,
  team,
  onEdit,
}: {
  person: Read<PlayerMe>;
  /** Whose season it is, over the words. */
  team?: string;
  look: Look;
  season: MySeason;
  lone: boolean;
  fresh: boolean;
  onEdit: () => void;
}) {
  const { guild, go } = useSeasonPlace();
  const now = useNow(person.serverClock);
  const search = clubSearch(guild);
  const next = person.nextGame;
  const name = person.name ?? person.registration.name;
  const number = person.numeral || person.registration.number || "";
  const calendar = (words: string) => (
    <Link
      to={playerPaths.schedule}
      search={search}
      className={buttonClass({ variant: "primary" })}
    >
      {words}
    </Link>
  );
  if (fresh && !person.registered)
    return (
      <SeasonNone
        team={team}
        lines={["Pick your", "number"]}
        art={<Sweater number="" colors={look.dark} />}
      >
        <Button variant="primary" data-tour="player-register" onClick={onEdit}>
          Register
        </Button>
      </SeasonNone>
    );
  return (
    <SeasonNone
      team={team}
      lines={["No games", season.season ? "that season" : "yet"]}
      art={
        <Sweater
          number={number}
          name={name}
          label={[name, number].filter(Boolean).join(", ")}
          colors={lone ? look.light : look.dark}
        />
      }
    >
      {season.season ? (
        <Button
          variant="primary"
          onClick={() => go(season.team ? { team: season.team } : {})}
        >
          {season.seasons[0]?.name}
        </Button>
      ) : lone || fresh ? (
        <>
          {calendar("Calendar")}
          <Button onClick={onEdit}>Edit profile</Button>
        </>
      ) : (
        <>
          {calendar(
            next
              ? `Next, ${dayWord(next.startsAt, now, next.timeZone ?? DEFAULT_TIMEZONE)}`
              : "Calendar",
          )}
          {season.team && (
            <Button onClick={() => go({})}>{ALL_TEAMS.name}</Button>
          )}
        </>
      )}
    </SeasonNone>
  );
}
