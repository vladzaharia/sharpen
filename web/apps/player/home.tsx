import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight } from "lucide-react";
import { lazy, useEffect, useRef } from "react";
import { NO_GOALIE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { JerseyDisc, rinkPositionForSlot, useChangeMotion } from "../../brand";
import { rinkPositionName } from "../../brand/rink";
import { PLAYER_POLL_MS } from "../../poll";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { Badge, Failure, focusAfterDialog } from "../../ui";
import { useWorkspace } from "../../workspace";
import { PlayerCoach } from "../hone/entry";
import {
  type Hero,
  homeQuery,
  type PlayerHome,
  type Read,
  type StreamItem,
} from "./api";
import { PlayerPage, usePlayerIdentity } from "./app";
import { GameExtras, linkedEvents } from "./game-extras";
import { GameDetailsLink } from "./game-link";
import { GameReply } from "./game-reply";
import { useGameTour } from "./game-tour";
import { HomeBoard } from "./home-board";
import { MatchContent, Matchup, PlayerPlace, useMatchup } from "./matchup";
import { NoGames } from "./no-games";
import {
  ClashLine,
  currentOffer,
  GameClock,
  GameStatusBadge,
  GuestGame,
  LastGameRow,
  LateControl,
  myLineWords,
  OfferRows,
  PlayerDuties,
  PlayerLoading,
  playerSearch,
  plural,
  Reconfirm,
  StreamRow,
  SubReply,
  useAnswerer,
  useGameStarted,
  WaitlistLine,
} from "./shared";
import { profileTeams } from "./teams";

type Lineup = NonNullable<Hero["lineup"]>;

/** Duties covered of duties on: counts only, from the server. */
function dutyFact(row: Hero["game"]) {
  const count = row.dutyCount;
  if (!count || count.total === 0) return null;
  return `${count.covered} of ${count.total} covered`;
}

function GameLink({ row }: { row: Hero["game"] }) {
  return (
    <GameDetailsLink
      guide
      className="player-hero__game button button--quiet"
      origin="home"
      gameId={row.id}
    >
      Game details <ArrowRight size={17} aria-hidden />
    </GameDetailsLink>
  );
}

function IceCard({ hero, full }: { hero: Hero; full: boolean }) {
  const { game: row, counts, lineup } = hero;
  const { value, busy, isBusy, receipt, answer, runningLate, onTime, dialog } =
    useAnswerer(row, "inline");
  const { state } = useMatchup(row, hero.stage);
  const started = useGameStarted(row, true) || state !== "scheduled";
  const ended = state === "ended";
  const skaters = counts?.skaters;
  const noGoalie = !ended && counts?.goalies.in === 0 && !lineup?.goalie;
  const ref = useChangeMotion<HTMLParagraphElement>(
    receipt ?? undefined,
    "receipt",
  );
  return (
    <section
      className="player-ice"
      aria-label={row.guest || started ? "Your spot" : "Your answer"}
    >
      {row.guest ? (
        !ended && <GuestGame row={row} />
      ) : (
        <PlayerPlace
          row={row}
          lineup={lineup}
          reply={
            !started &&
            !row.reconfirm && (
              <GameReply
                full={full}
                row={row}
                value={value}
                busy={busy}
                answer={answer}
              />
            )
          }
        >
          {!started &&
            !row.reconfirm &&
            hero.stage === "day" &&
            value === "in" && (
              <LateControl
                row={row}
                busy={isBusy("running-late")}
                runningLate={runningLate}
                onTime={onTime}
              />
            )}
        </PlayerPlace>
      )}
      {!started && !row.guest && <WaitlistLine guide row={row} />}
      {!started && !row.guest && row.reconfirm && <Reconfirm guide row={row} />}
      {!started && !row.guest && <ClashLine row={row} />}
      <div className="player-ice__summary">
        <p className="player-count" ref={ref} aria-live="polite">
          {receipt ??
            (skaters ? (
              <>
                {skaters.max && !ended
                  ? `${skaters.in} of ${skaters.max} skaters`
                  : plural(skaters.in, "skater")}
                {noGoalie ? (
                  <Badge tone="warning">{NO_GOALIE}</Badge>
                ) : (
                  counts &&
                  counts.goalies.in > 0 && (
                    <span>· {plural(counts.goalies.in, "goalie")}</span>
                  )
                )}
              </>
            ) : null)}
        </p>
        <GameLink row={row} />
      </div>
      {!started && dialog}
    </section>
  );
}

function LinePlayer({
  player,
  position,
  goalie = false,
}: {
  player: NonNullable<Lineup["goalie"]>;
  position: string | null;
  goalie?: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <li
      className={
        goalie
          ? "player-lineup__row player-lineup__row--goalie"
          : "player-lineup__row"
      }
    >
      <Link
        to={playerPaths.person}
        search={playerSearch(guild)}
        params={{ personId: player.personId }}
      >
        <JerseyDisc number={player.numeral} />
        <b>{player.name}</b>
        {position && <span>{position}</span>}
      </Link>
    </li>
  );
}

function lineupDetails(hero: Hero, viewer: string | null | undefined) {
  const { lineup } = hero;
  if (!lineup) return null;
  const goalie =
    lineup.goalie?.personId === viewer || lineup.label === "G1"
      ? null
      : lineup.goalie;
  if (!lineup.mates.length && !goalie) return null;
  return (
    <section className="player-lineup">
      <h2>
        {!lineup.mates.length
          ? "Lineup"
          : lineup.label.startsWith("D")
            ? "Your pair"
            : "Your line"}
      </h2>
      <ul className="player-rows">
        {lineup.mates.map((mate) => {
          const role = mate.slot && rinkPositionForSlot(mate.slot);
          const position = role
            ? rinkPositionName(role)
            : ((
                {
                  C: "Center",
                  W: "Wing",
                  D: "Defense",
                  LW: "Left wing",
                  RW: "Right wing",
                } as Record<string, string>
              )[mate.position ?? ""] ?? mate.position);
          return (
            <LinePlayer key={mate.personId} player={mate} position={position} />
          );
        })}
        {goalie && <LinePlayer goalie player={goalie} position="In goal" />}
      </ul>
    </section>
  );
}

function FinalCard({ row }: { row: Hero["game"] }) {
  const me = usePlayerIdentity();
  const line = row.guest ? null : (row.myLine ?? null);
  const words = myLineWords(line);
  const mvp = row.guest ? null : (row.result?.mvp ?? null);
  const numeral =
    me.data &&
    (profileTeams(me.data).find((team) => team.id === row.teamId)?.numeral ||
      me.data.numeral);
  const points =
    line && !line.goalie && line.points > 0
      ? plural(line.points, "point")
      : null;
  return (
    <div className="player-final">
      {mvp || words ? (
        <div className="player-duo">
          {mvp ? (
            <p className="player-duo__item">
              <span>
                <span className="player-lineup__label">MVP</span>
                <b>{mvp}</b>
              </span>
            </p>
          ) : null}
          {words ? (
            <p className="player-duo__item">
              {numeral ? (
                <span>
                  <JerseyDisc number={numeral} size={44} />
                </span>
              ) : null}
              <span>
                <span className="player-lineup__label">You</span>
                <b>{words}</b>
              </span>
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="player-final__bar">
        {points ? (
          <p className="player-note">
            <b>{points}.</b>
          </p>
        ) : null}
        <GameLink row={row} />
      </div>
      <GameStatusBadge row={row} />
    </div>
  );
}

function streamKey(item: StreamItem) {
  switch (item.kind) {
    case "ask":
      return `ask-${item.ask.askId}`;
    case "ice":
      return `ice-${item.session.key}`;
    case "event":
      return `event-${item.event.id}`;
    default:
      return `${item.kind}-${item.game.id}`;
  }
}

function HomeBody({ data }: { data: Read<PlayerHome> }) {
  const { guild } = useWorkspace();
  const now = Math.floor(
    useSessionClock(
      [
        ...data.stream.flatMap((item) =>
          item.kind === "ice" ? [item.session] : [],
        ),
        ...(data.availableIce ?? []),
        ...data.sharpening.map(({ expiresAt }) => ({ startsAt: expiresAt })),
      ],
      data.timeZone,
      data.serverClock,
      30,
    ),
  );
  // A removed pick also removes the control the sheet would return to.
  const focused = useRef<HTMLElement | null>(null);
  const more = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === document.body)
      return focusAfterDialog(
        () => more.current ?? document.querySelector<HTMLElement>("main h1"),
      );
  });
  const hero = data.hero;
  const featured = data.stream.find((item) => item.kind === "ask");
  const row = hero?.game ?? featured?.ask.game;
  const related = new Set(
    hero ? linkedEvents(hero).map((event) => event.id) : [],
  );
  const acts = data.stream.filter(
    (item) =>
      item !== featured &&
      (item.kind !== "ice" || item.session.endsAt > now) &&
      !(
        item.kind === "event" &&
        (related.has(item.event.id) ||
          !data.teams.some((team) => team.id === item.event.teamId))
      ) &&
      !(
        row &&
        (item.kind === "game" ||
          item.kind === "unanswered" ||
          item.kind === "time-changed") &&
        item.game.id === row.id
      ),
  );
  const urgent = acts.filter((item) => item.actBy !== null);
  const rest = acts.filter((item) => item.actBy === null);
  const offers = data.sharpening.filter((offer) => currentOffer(offer, now));
  const last = hero?.stage === "final" ? null : data.lastGame;
  const coming = acts.length > 0 || offers.length > 0;
  const hasStream = coming || !!last;
  const me = usePlayerIdentity();
  const full = useGameTour({
    row,
    hero,
    me: me.data,
    now,
    ask: hero ? undefined : featured?.ask,
    roster: !!hero,
    late: hero?.stage === "day",
    home: true,
  });
  const line =
    hero && hero.stage !== "final" && !hero.game.guest
      ? lineupDetails(hero, me.data?.personId)
      : null;
  const duties =
    hero &&
    hero.stage !== "final" &&
    !hero.game.guest &&
    (hero.game.duties.length > 0 || dutyFact(hero.game)) ? (
      <PlayerDuties
        row={hero.game}
        assignments={hero.game.duties.map((duty) => ({
          duty,
          mayPass: hero.stage !== "started",
        }))}
        summary={dutyFact(hero.game)}
      />
    ) : null;
  const rows = (items: StreamItem[]) =>
    items.map((item) => (
      <StreamRow
        key={streamKey(item)}
        item={item}
        now={now}
        timeZone={data.timeZone}
      />
    ));
  const activity = coming && (
    <section className="player-home__stream">
      <div className="player-stream-heading">
        <h2>Coming up</h2>
        <Link
          ref={more}
          className="button button--quiet player-more-link"
          to={playerPaths.schedule}
          search={playerSearch(guild)}
        >
          Calendar <ChevronRight aria-hidden size={17} />
        </Link>
      </div>
      <ul
        className="player-rows calendar-list"
        aria-label="Coming up"
        onFocusCapture={(event) => {
          if (event.currentTarget.contains(event.target))
            focused.current = event.target;
        }}
      >
        {rows(urgent)}
        <OfferRows offers={offers} now={now} timeZone={data.timeZone} />
        {rows(rest)}
      </ul>
    </section>
  );
  const recent = last && (
    <ul className="player-rows player-home__recent">
      <LastGameRow row={last} now={now} />
    </ul>
  );
  const side = (line || duties || hasStream) && (
    <div className="player-home__side">
      {line}
      {duties}
      {activity}
      {recent}
    </div>
  );
  const board = (
    <HomeBoard
      data={data}
      me={me.data}
      now={now}
      featured={row?.id}
      last={!row && !coming ? last : null}
    >
      {!row && coming && side}
    </HomeBoard>
  );
  if (!row)
    return coming ? board : <NoGames teams={data.teams}>{board}</NoGames>;
  const busySide =
    (line && duties) ||
    (coming && (line || duties || last || acts.length + offers.length >= 3));
  return (
    <div className="player-home">
      <div className="player-hero">
        <Matchup
          home
          row={row}
          stage={hero?.stage}
          lockerRoom={hero?.lockerRoom}
          jersey={hero?.jersey}
        />
      </div>
      <MatchContent
        className={
          busySide
            ? "player-home__decisions player-home__decisions--busy"
            : "player-home__decisions"
        }
        personal={!!hero && !row.guest}
      >
        <div className="player-home__game" key={row.id}>
          {hero ? (
            hero.stage === "final" ? (
              <FinalCard row={row} />
            ) : (
              <IceCard hero={hero} full={full} />
            )
          ) : (
            featured && (
              <section className="player-ice">
                <SubReply row={row} ask={featured.ask} />
                <GameLink row={row} />
              </section>
            )
          )}
          {hero && <PlayerCoach row={row} />}
          {hero && featured && (
            <ul className="player-rows player-home__invitation">
              {rows([featured])}
            </ul>
          )}
          {hero && <GameExtras read={data} hero={hero} now={now} home />}
          {!hasStream && hero?.stage === "far" && (
            <Link
              className="button button--secondary"
              to={playerPaths.schedule}
              search={playerSearch(guild)}
            >
              View calendar
            </Link>
          )}
        </div>
        {side}
        {board}
      </MatchContent>
    </div>
  );
}

const PersonalHome = lazy(async () => ({
  default: (await import("./schedule")).PersonalHome,
}));
export function HomePage() {
  const scope = useWorkspace();
  const { guild } = scope;
  const teamOn = moduleOn(scope, "team");
  const home = useQuery({
    ...homeQuery(guild),
    enabled: teamOn,
    refetchOnMount: "always",
    refetchInterval: (query) =>
      query.state.data?.hero ? PLAYER_POLL_MS : false,
  });
  if (!teamOn) return <PersonalHome />;
  const read =
    home.isSuccess && home.isFetchedAfterMount && home.data.guildId === guild
      ? home.data
      : undefined;
  const hasMatchup =
    read?.hero || read?.stream.some((item) => item.kind === "ask");
  return (
    <PlayerPage
      title="Next"
      kind="bare"
      className={hasMatchup && !home.isError ? "" : "app-content"}
    >
      {home.isError || home.isPaused || (home.isFetchedAfterMount && !read) ? (
        <Failure
          error={home.error ?? new Error("Home unavailable.")}
          retry={() => void home.refetch()}
        />
      ) : !read ? (
        <PlayerLoading />
      ) : (
        <GameClock value={read.serverClock}>
          <HomeBody key={guild} data={read} />
        </GameClock>
      )}
    </PlayerPage>
  );
}
