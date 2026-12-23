import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Share2, SquarePen, TriangleAlert } from "lucide-react";
import { type CSSProperties, useRef, useState } from "react";
import { Button, Failure, Sweater } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintColors, paintProps } from "../../../packages/ui/src/paint";
import { Poster } from "../../../packages/ui/src/poster";
import { MY_PROFILE } from "../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError } from "../../client";
import { playerPaths } from "../../routes";
import { meQuery, type PlayerMe, type Read } from "./api";
import { usePlayerIdentity } from "./app";
import { dayWord } from "./next/words";
import { ALL_TEAMS } from "./preferred-team";
import { RegisterDialog } from "./register-sheet";
import { SeasonBack } from "./season-back";
import { Beside } from "./season-beside";
import {
  Art,
  Foot,
  Scrub,
  ScrubWaits,
  Sums,
  TurnButton,
  useTurn,
} from "./season-card";
import { SeasonFrame } from "./season-frame";
import { bestAt, figureOf } from "./season-log";
import { type Look, lookOf } from "./season-look";
import { type MySeason, useMySeason, useSeasonPlace } from "./season-read";
import { ShareSeason } from "./season-share";
import { PickTask, RecordTask } from "./season-tasks";
import { TeamRail, useMates } from "./season-team";
import { clubSearch, useNow } from "./shared";
import { SuspendedStrip, useSuspension } from "./suspension";

const refused = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404].includes(error.status);

export function SeasonPage() {
  const { guild, view } = useSeasonPlace();
  const me = useQuery(meQuery(guild));
  const known = usePlayerIdentity().data;
  if (me.data)
    return (
      <Ready
        key={me.data.personId}
        person={me.data}
        failed={me.isError ? () => void me.refetch() : undefined}
      />
    );
  const look = lookOf(known?.teams[0], true);
  return (
    <SeasonFrame
      of="me"
      title={MY_PROFILE}
      view={view === "team" ? "team" : "me"}
      paint={look.hero}
      waits={!(me.isError && refused(me.error))}
    >
      {me.isError && refused(me.error) ? (
        <div className="stride-season__none">
          <Failure error={me.error} retry={() => void me.refetch()} />
        </div>
      ) : (
        <>
          {me.isError && <FailedStrip retry={() => void me.refetch()} />}
          <WaitingCard look={look} busy={!me.isError} />
        </>
      )}
    </SeasonFrame>
  );
}

export function FailedStrip({
  retry,
  words = "Couldn’t load your season.",
}: {
  retry: () => void;
  words?: string;
}) {
  return (
    <div className="stride-season__trouble" role="alert">
      <TriangleAlert aria-hidden />
      <span>{words}</span>
      <button type="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

/** The same card without its numbers. */
function WaitingCard({ look, busy }: { look: Look; busy: boolean }) {
  return (
    <div className="stride-season__card" aria-busy={busy}>
      <div className="stride-season__card-side" data-side>
        {busy && <span className="sr-only">Loading</span>}
        <Art person={{ name: "", numeral: "" }} colors={look.dark} />
        <Foot look={look}>
          <ScrubWaits sums />
          <div className="stride-season__card-do">
            <ShareButton disabled />
            <TurnButton turn={() => {}} disabled />
          </div>
        </Foot>
      </div>
    </div>
  );
}

const ShareButton = (props: { disabled?: boolean; onClick?: () => void }) => (
  <Button variant="primary" size="big" wide {...props}>
    <Share2 aria-hidden /> Share my card
  </Button>
);

type Task = "edit" | "pick" | "record" | "share";

function Ready({
  person,
  failed,
}: {
  person: Read<PlayerMe>;
  failed?: () => void;
}) {
  const place = useSeasonPlace();
  const season = useMySeason(person, place);
  const suspension = useSuspension(person);
  const [task, setTask] = useState<Task | null>(null);
  const close = () => setTask(null);
  const { teams } = person;
  const team = teams.find(({ id }) => id === season.team) ?? teams[0];
  const inTeam = place.view === "team" && !!team;
  const mates = useMates(inTeam ? team.id : undefined);
  const look = lookOf(team, true);
  const { line, games } = season;
  // A person without a league record has no season, only a sweater to fill in.
  const fresh = !person.registered || !person.personId;
  const lone = !fresh && !teams.length && !line;
  // Somebody linked to a league player has a season before they register.
  const none = !person.personId || (!line && !season.waiting);
  const several = teams.length > 1 || season.seasons.length > 1;
  const best = season.season ? undefined : games[bestAt(games)];
  const numeral =
    teams.find(({ id }) => id === season.team)?.numeral || person.numeral;
  const retry = failed ?? (season.error ? season.retry : undefined);
  const beside = (
    <Beside
      person={person}
      suspension={suspension}
      best={best}
      onRecord={() => setTask("record")}
    />
  );
  return (
    <>
      <SeasonFrame
        of="me"
        title={MY_PROFILE}
        view={inTeam ? "team" : "me"}
        paint={none && !inTeam ? "steel" : look.hero}
        dress={none && !inTeam}
        picked={season.team ?? (inTeam ? team.id : undefined)}
        team={team}
        teamPicker={
          teams.length > 1
            ? {
                current:
                  teams.find(({ id }) => id === season.team) ?? ALL_TEAMS,
                choices: inTeam ? teams : [ALL_TEAMS, ...teams],
                select: (next) =>
                  place.go(
                    {
                      ...(next !== ALL_TEAMS.id && { team: next }),
                      ...(inTeam && { view: "team" }),
                    },
                    true,
                  ),
              }
            : undefined
        }
        beside={inTeam || none ? undefined : beside}
        under={none && !inTeam ? beside : undefined}
        line={
          inTeam ? (
            <p>{mates.read.data && "Played this season"}</p>
          ) : (fresh && (!person.personId || !line)) || lone ? undefined : (
            <>
              {several ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setTask("pick")}
                >
                  {season.name ?? "Season"}
                  <ChevronDown data-chevron aria-hidden />
                </button>
              ) : (
                <p>{season.name}</p>
              )}
              {!season.season && (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setTask("edit")}
                >
                  <SquarePen aria-hidden />{" "}
                  {person.registered ? "Edit" : "Register"}
                </button>
              )}
            </>
          )
        }
      >
        {inTeam ? (
          <TeamRail team={team} mates={mates} />
        ) : (
          <>
            {retry ? (
              <FailedStrip retry={retry} />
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
                onEdit={() => setTask("edit")}
              />
            ) : line ? (
              <MyCard
                key={`${season.team}/${season.season}`}
                person={person}
                look={look}
                season={season}
                line={line}
                numeral={numeral}
                onShare={() => setTask("share")}
              />
            ) : (
              <WaitingCard look={look} busy={!retry} />
            )}
          </>
        )}
      </SeasonFrame>
      {suspension.dialog}
      {task === "edit" && <RegisterDialog me={person} onClose={close} />}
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
  onShare,
}: {
  person: PlayerMe;
  look: Look;
  season: MySeason;
  line: NonNullable<MySeason["line"]>;
  numeral: string;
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
        <Foot look={look}>
          <Sums line={line} goalie={goalie} />
          {games.length ? (
            <Scrub
              key={games.length}
              games={games}
              goalie={goalie}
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
  onEdit,
}: {
  person: Read<PlayerMe>;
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
  const calendar = (words: string, primary = true) => (
    <Link
      to={playerPaths.schedule}
      search={search}
      className={buttonClass({
        variant: primary ? "primary" : "secondary",
        size: "big",
        wide: true,
      })}
    >
      {words}
    </Link>
  );
  if (fresh && !person.registered)
    return (
      <div className="stride-season__none" data-new>
        <Sweater number="" colors={look.dark} />
        <Poster as="h2" lines={["Pick your", "number"]} />
        <div className="stride-season__stand">
          <Button
            variant="primary"
            size="big"
            wide
            data-tour="player-register"
            onClick={onEdit}
          >
            Register
          </Button>
        </div>
      </div>
    );
  return (
    <div className="stride-season__none" data-lone={lone || undefined}>
      <Sweater
        number={number}
        name={name?.split(" ")[0]}
        label={[name, number].filter(Boolean).join(", ")}
        colors={lone ? look.light : look.dark}
      />
      <Poster
        as="h2"
        lines={["No games", season.season ? "that season" : "yet"]}
      />
      <div className="stride-season__stand">
        {season.season ? (
          <Button
            variant="primary"
            size="big"
            wide
            onClick={() => go(season.team ? { team: season.team } : {})}
          >
            {season.seasons[0]?.name}
          </Button>
        ) : lone || fresh ? (
          <>
            {calendar("Find ice")}
            <Button size="big" wide onClick={onEdit}>
              Edit profile
            </Button>
          </>
        ) : (
          <>
            {calendar(
              next
                ? `Next, ${dayWord(next.startsAt, now, next.timeZone ?? DEFAULT_TIMEZONE)}`
                : "Calendar",
            )}
            {season.team && (
              <Button size="big" wide onClick={() => go({})}>
                {ALL_TEAMS.name}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
