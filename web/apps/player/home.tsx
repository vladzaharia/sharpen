import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, ChartNoAxesColumn } from "lucide-react";
import { GAME_STATS, NO_GOALIE } from "../../../src/copy";
import { JerseyDisc, motionClass, useChangeMotion } from "../../brand";
import { playerPaths } from "../../routes";
import { Badge, Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import {
  type Hero,
  homeQuery,
  meQuery,
  type PlayerHome,
  type StreamItem,
} from "./api";
import { PlayerApp } from "./app";
import { Matchup, PlayerPlace } from "./matchup";
import { NoGames } from "./no-games";
import {
  ClashLine,
  DutyLine,
  GameAnswer,
  GameClock,
  GameStatusBadge,
  GuestGame,
  LastGameRow,
  LateControl,
  myLineWords,
  OfferRows,
  PlayerLoading,
  playerSearch,
  plural,
  Reconfirm,
  StreamRow,
  SubReply,
  useAnswerer,
  useGameStarted,
  useNow,
  WaitlistLine,
} from "./shared";
import "./css/home.css";

type Lineup = NonNullable<Hero["lineup"]>;

/** Duties covered of duties on: counts only, from the server. */
function dutyFact(row: Hero["game"]) {
  const count = row.dutyCount;
  if (!count || count.total === 0) return null;
  return count.covered >= count.total
    ? "All duties covered."
    : `${plural(count.covered, "duty", "duties")} covered of ${count.total}.`;
}

function GameLink({ row }: { row: Hero["game"] }) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="player-hero__game button button--quiet"
      to={playerPaths.game}
      params={{ gameId: row.id }}
      search={playerSearch(guild)}
    >
      Open game <ArrowUpRight size={17} aria-hidden />
    </Link>
  );
}

function IceCard({ hero }: { hero: Hero }) {
  const { game: row, counts, lineup } = hero;
  const { value, busy, isBusy, receipt, answer, runningLate, onTime, dialog } =
    useAnswerer(row, "inline");
  const started = useGameStarted(row, true) || hero.stage === "started";
  const skaters = counts?.skaters;
  const noGoalie = counts?.goalies.in === 0 && !lineup?.goalie;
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
        <GuestGame row={row} />
      ) : (
        <PlayerPlace row={row} lineup={lineup}>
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
      {!started && !row.guest && <WaitlistLine row={row} />}
      {!started &&
        !row.guest &&
        (row.reconfirm ? (
          <Reconfirm row={row} />
        ) : (
          <GameAnswer value={value} busy={busy} answer={answer} />
        ))}
      {!started && !row.guest && <ClashLine row={row} />}
      <div className="player-ice__summary">
        <p className="player-count" ref={ref} aria-live="polite">
          {receipt ??
            (skaters ? (
              <>
                {skaters.max
                  ? `${skaters.in} of ${skaters.max} skaters`
                  : plural(skaters.in, "skater")}
                {noGoalie && <Badge tone="warning">{NO_GOALIE}</Badge>}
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
  position: string;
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
        <span>{position}</span>
      </Link>
    </li>
  );
}

function LineupDetails({ hero }: { hero: Hero }) {
  const { game: row, lineup } = hero;
  const duties = dutyFact(row);
  const { guild } = useWorkspace();
  const me = useQuery({ ...meQuery(guild), retry: false });
  const goalie = lineup?.goalie;
  return (
    <section className="player-lineup">
      <h2>{lineup ? "Your line" : "Duties"}</h2>
      <ul className="player-rows">
        {lineup?.mates.map((mate) => (
          <LinePlayer
            key={mate.personId}
            player={mate}
            position={mate.position}
          />
        ))}
        {goalie && goalie.personId !== me.data?.personId && (
          <LinePlayer goalie player={goalie} position="In goal" />
        )}
        {row.duties.map((duty) => (
          <li key={duty} className="player-lineup__row">
            <DutyLine duty={duty} />
          </li>
        ))}
      </ul>
      {duties && <p className="player-note">{duties}</p>}
    </section>
  );
}

function FinalCard({ row }: { row: Hero["game"] }) {
  const { guild } = useWorkspace();
  const me = useQuery({ ...meQuery(guild), retry: false });
  const line = row.myLine ?? null;
  const words = myLineWords(line);
  const mvp = row.result?.mvp ?? null;
  const numeral = me.data?.numeral;
  const points =
    line && !line.goalie && line.points > 0
      ? plural(line.points, "point")
      : null;
  return (
    <div className="player-final">
      {mvp || words ? (
        <div className="player-duo">
          {mvp ? (
            <p className={`player-duo__item ${motionClass.enter}`}>
              <span>
                <span className="player-lineup__label">MVP</span>
                <b>{mvp}</b>
              </span>
            </p>
          ) : null}
          {words ? (
            <p className={`player-duo__item ${motionClass.enter}`}>
              {numeral ? (
                <span className={motionClass.pop}>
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
        <Link
          className="button button--ink"
          to={playerPaths.game}
          params={{ gameId: row.id }}
          search={playerSearch(guild)}
        >
          <ChartNoAxesColumn size={17} aria-hidden /> {GAME_STATS}
        </Link>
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

function HomeBody({ data }: { data: PlayerHome }) {
  const { guild } = useWorkspace();
  const now = useNow(data.now);
  const hero = data.hero;
  const featured = data.stream.find((item) => item.kind === "ask");
  const row = hero?.game ?? featured?.ask.game;
  const acts = data.stream.filter(
    (item) =>
      item !== featured &&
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
  const offers = data.sharpening;
  const last = hero?.stage === "final" ? null : data.lastGame;
  const hasStream = acts.length > 0 || offers.length > 0 || !!last;
  const line =
    hero &&
    hero.stage !== "final" &&
    !hero.game.guest &&
    (hero.lineup || hero.game.duties.length > 0 || dutyFact(hero.game));
  const rows = (items: StreamItem[]) =>
    items.map((item) => (
      <StreamRow
        key={streamKey(item)}
        item={item}
        now={now}
        timeZone={data.timeZone}
      />
    ));
  if (!row && !hasStream) return <NoGames teams={data.teams} />;
  const activity = hasStream && (
    <section className="player-home__stream">
      <div className="player-stream-heading">
        <h2>Activity</h2>
        <Link
          className="button button--quiet player-more-link"
          to={playerPaths.schedule}
          search={playerSearch(guild)}
        >
          Schedule <ArrowUpRight aria-hidden size={17} />
        </Link>
      </div>
      <ul className="player-rows" aria-label="Activity">
        {rows(urgent)}
        <OfferRows offers={offers} now={now} timeZone={data.timeZone} />
        {rows(rest)}
        {last && <LastGameRow row={last} now={now} />}
      </ul>
    </section>
  );
  if (!row) return <div className="player-home__side">{activity}</div>;
  return (
    <div className="player-home">
      <div className="player-hero">
        <Matchup
          row={row}
          stage={hero?.stage}
          lockerRoom={hero?.lockerRoom}
          jersey={hero?.jersey}
        />
      </div>
      <div className="app-content">
        <div className="player-columns player-home__decisions">
          {hero ? (
            hero.stage === "final" ? (
              <FinalCard row={row} />
            ) : (
              <IceCard hero={hero} key={row.id} />
            )
          ) : (
            featured && (
              <section className="player-ice">
                <SubReply row={row} ask={featured.ask} />
                <GameLink row={row} />
              </section>
            )
          )}
          {hero && featured ? (
            <ul className="player-rows player-home__side">
              {rows([featured])}
            </ul>
          ) : line && hero ? (
            <LineupDetails hero={hero} />
          ) : (
            activity
          )}
        </div>
        {hero && (featured || line) && (
          <div className="player-columns player-home__next">
            {featured && line && <LineupDetails hero={hero} />}
            {activity}
          </div>
        )}
        {!hasStream && hero?.stage === "far" && (
          <Link
            className="button button--secondary"
            to={playerPaths.schedule}
            search={playerSearch(guild)}
          >
            View schedule
          </Link>
        )}
      </div>
    </div>
  );
}

export function HomePage() {
  const { guild } = useWorkspace();
  const home = useQuery(homeQuery(guild));
  const hasMatchup =
    home.data?.hero || home.data?.stream.some((item) => item.kind === "ask");
  return (
    <PlayerApp title="Home" fullBleed={!!hasMatchup && !home.isError}>
      {home.isPending ? (
        <PlayerLoading />
      ) : home.isError ? (
        <Failure error={home.error} retry={() => void home.refetch()} />
      ) : (
        <GameClock value={home.data.now}>
          <HomeBody data={home.data} />
        </GameClock>
      )}
    </PlayerApp>
  );
}
