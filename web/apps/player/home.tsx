import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChartNoAxesColumn, DoorOpen, Shirt } from "lucide-react";
import { useEffect, useRef } from "react";
import { GAME_STATS, NO_GOALIE } from "../../../src/copy";
import {
  CapacityTicks,
  FactsRow,
  GameHero,
  JerseyDisc,
  motionClass,
  play,
  SegmentScore,
  SegmentTime,
} from "../../brand";
import { playerPaths } from "../../routes";
import { Badge, Failure, Panel } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  type Hero,
  homeQuery,
  meQuery,
  type PlayerHome,
  type StreamItem,
} from "./api";
import { PlayerApp } from "./app";
import { NoGames } from "./no-games";
import {
  ClashLine,
  clock,
  DutyLine,
  dateShort,
  GameAnswer,
  GameClock,
  GameStatusBadge,
  GuestGame,
  LastGameRow,
  LateControl,
  myLineWords,
  OfferRows,
  opponentTeam,
  ownTeam,
  PlayerLoading,
  PuckDrop,
  plural,
  previousTime,
  Reconfirm,
  relativeDay,
  StreamRow,
  splitClock,
  TimeChangedBadge,
  useAnswerer,
  useGameStarted,
  useNow,
  waitlistWords,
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

function GoalieRow({ lineup }: { lineup: Lineup }) {
  const goalie = lineup.goalie;
  if (!goalie) return null;
  return (
    <div
      className={`player-lineup__row player-lineup__row--goalie ${motionClass.enter}`}
    >
      {goalie.numeral ? (
        <span className={`player-lineup__disc ${motionClass.pop}`}>
          <JerseyDisc number={goalie.numeral} size={24} />
        </span>
      ) : null}
      <span className="player-lineup__who">
        <span className="player-lineup__label">In goal</span>
        <b>{goalie.name}</b>
      </span>
    </div>
  );
}

/** The ice card: answer, headcount, my spot, running late, and the receipt of a saved answer. */
function IceCard({ hero }: { hero: Hero }) {
  const row = hero.game;
  const { value, busy, isBusy, receipt, answer, runningLate, onTime, dialog } =
    useAnswerer(row);
  const counts = hero.counts;
  const skaters = counts?.skaters;
  // One answer for "no goalie": the lineup's goalie counts as one.
  const noGoalie = counts
    ? counts.goalies.in === 0 && !hero.lineup?.goalie
    : false;
  const day = hero.stage === "day";
  const waitlist = waitlistWords(row);
  const lineup = hero.lineup ?? null;
  const dutyLine = dutyFact(row);
  const lateButton =
    !row.guest && !row.reconfirm && day && value === "in" ? (
      <LateControl
        row={row}
        busy={isBusy("running-late")}
        runningLate={runningLate}
        onTime={onTime}
      />
    ) : null;
  const receiptNode = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (receipt && receiptNode.current) play(receiptNode.current, "receipt");
  }, [receipt]);
  return (
    <section
      className="player-ice"
      aria-label={row.guest ? "Your spot" : "Your answer"}
    >
      {row.guest ? (
        <GuestGame row={row} />
      ) : row.reconfirm ? (
        <Reconfirm row={row} />
      ) : hero.stage === "started" ? null : (
        <GameAnswer value={value} busy={busy} answer={answer} />
      )}
      {skaters?.max ? (
        <CapacityTicks
          label="Skaters"
          filled={skaters.in}
          capacity={skaters.max}
        />
      ) : skaters ? (
        <p className="player-count">
          Skaters <b>{skaters.in}</b> in
        </p>
      ) : null}
      {noGoalie ? (
        <p className="player-count">
          <Badge tone="warning">{NO_GOALIE}</Badge>
        </p>
      ) : null}
      {waitlist ? <p className="player-count">{waitlist}</p> : null}
      <ClashLine row={row} />
      {row.duties.map((duty) => (
        <DutyLine className="player-count" duty={duty} key={duty} />
      ))}
      {dutyLine ? <p className="player-count">{dutyLine}</p> : null}
      {!row.guest && (row.spot || lineup) ? (
        <div className="player-lineup">
          <div className="player-lineup__row">
            <span className={`player-lineup__who ${motionClass.enter}`}>
              <span className="player-lineup__label">Your spot</span>
              <b>{row.spot ?? lineup?.label}</b>
            </span>
            {lateButton}
          </div>
          {lineup ? <GoalieRow lineup={lineup} /> : null}
        </div>
      ) : lateButton ? (
        <div className="player-lineup">
          <div className="player-lineup__row">
            <span />
            {lateButton}
          </div>
        </div>
      ) : null}
      {receipt ? (
        <p className="player-note" ref={receiptNode} aria-live="polite">
          {receipt}
        </p>
      ) : null}
      {hero.stage !== "started" ? dialog : null}
    </section>
  );
}

/** Started: my line with its mates, the goalie, and how the duties stand. */
function StartedCard({ hero }: { hero: Hero }) {
  const { guild } = useWorkspace();
  const me = useQuery({ ...meQuery(guild), retry: false });
  const lineup = hero.lineup;
  if (!lineup) return null;
  const duty = dutyFact(hero.game);
  const mine = me.data?.numeral;
  return (
    <ul
      className="panel player-lineup player-lineup--panel"
      aria-label="Your line"
    >
      <li className={`player-lineup__row ${motionClass.enter}`}>
        <span className="player-lineup__who">
          <span className="player-lineup__label">Your line</span>
          <b>{lineup.label}</b>
        </span>
        <span className="player-lineup__mates">
          {mine ? (
            <span className={motionClass.pop}>
              <JerseyDisc number={mine} size={24} variant="me" />
            </span>
          ) : null}
          {lineup.mates.map((mate) =>
            mate.numeral ? (
              <span
                className={motionClass.pop}
                key={mate.personId}
                title={mate.name}
              >
                <JerseyDisc number={mate.numeral} size={24} />
              </span>
            ) : null,
          )}
        </span>
      </li>
      {lineup.goalie ? (
        <li>
          <GoalieRow lineup={lineup} />
        </li>
      ) : null}
      {duty ? (
        <li className="player-lineup__duties">
          <p className="player-note">
            <b>{duty}</b>
          </p>
        </li>
      ) : null}
    </ul>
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
                  <JerseyDisc number={numeral} size={40} variant="me" />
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
          className="button button--secondary"
          to={playerPaths.game}
          params={{ gameId: row.id }}
          search={scopedSearch({}, guild)}
        >
          <ChartNoAxesColumn size={17} aria-hidden /> {GAME_STATS}
        </Link>
      </div>
      <GameStatusBadge row={row} />
    </div>
  );
}

function HeroBlock({
  hero,
  now,
  serverNow,
}: {
  hero: Hero;
  now: number;
  serverNow: number;
}) {
  const row = hero.game;
  const { guild } = useWorkspace();
  const started = useGameStarted(row, true);
  if (started && hero.stage !== "started")
    hero = {
      ...hero,
      stage: "started",
      game: { ...row, state: "started", reconfirm: false },
    };
  const zone = row.timeZone;
  const final = hero.stage === "final";
  const { time, period } = splitClock(clock(row.startsAt, zone));
  const facts = [
    hero.lockerRoom ? { icon: DoorOpen, text: hero.lockerRoom } : null,
    hero.jersey
      ? {
          icon: Shirt,
          text: `${hero.jersey === "dark" ? "Dark" : "Light"} jersey`,
        }
      : null,
  ].filter((fact) => fact !== null);
  const left = ownTeam(row);
  const right = opponentTeam(row);
  const result = row.result;
  if (final) {
    return (
      <section className="player-hero">
        <GameHero
          left={left}
          right={right}
          top={{ text: `Final · ${dateShort(row.startsAt, zone)}` }}
          rink={row.place || undefined}
        >
          {result &&
          result.goalsFor !== null &&
          result.goalsAgainst !== null ? (
            <SegmentScore home={result.goalsFor} away={result.goalsAgainst} />
          ) : null}
        </GameHero>
        <FinalCard row={row} />
      </section>
    );
  }
  const topText =
    hero.stage === "started"
      ? "Started"
      : `${relativeDay(row.startsAt, now, zone)} · ${dateShort(row.startsAt, zone)}`.replace(
          /^(\w{3} \w{3} \d+) · \1$/,
          "$1",
        );
  return (
    <section className="player-hero">
      <Link
        className="player-hero__game"
        to={playerPaths.game}
        params={{ gameId: row.id }}
        search={scopedSearch({}, guild)}
        aria-label={`${row.teamName} vs ${row.opponent}, ${dateShort(row.startsAt, zone)}`}
      >
        <GameHero
          left={left}
          right={right}
          top={{ text: topText }}
          rink={row.place || undefined}
          under={
            row.previousStartsAt ? (
              <span className="player-moved">
                <TimeChangedBadge />
                <s>was {previousTime(row, zone)}</s>
              </span>
            ) : hero.stage === "day" ? (
              <PuckDrop startsAt={row.startsAt} serverNow={serverNow} />
            ) : undefined
          }
        >
          <SegmentTime time={time} period={period} />
        </GameHero>
      </Link>
      {facts.length ? <FactsRow items={facts} /> : null}
      {hero.stage === "started" && hero.lineup ? (
        <StartedCard hero={hero} />
      ) : (
        <IceCard hero={hero} />
      )}
    </section>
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
  const heroId = hero && hero.stage !== "final" ? hero.game.id : null;
  const acts = data.stream.filter(
    (item) =>
      !(
        heroId &&
        (item.kind === "game" ||
          item.kind === "unanswered" ||
          item.kind === "time-changed") &&
        item.game.id === heroId
      ),
  );
  const urgent = acts.filter((item) => item.actBy !== null);
  const rest = acts.filter((item) => item.actBy === null);
  const offers = data.sharpening;
  const last = hero?.stage === "final" ? null : data.lastGame;
  const hasStream = acts.length > 0 || offers.length > 0 || !!last;
  if (!hero && !hasStream) return <NoGames teams={data.teams} />;
  const quiet = !hero || hero.stage === "far";
  const iceOnly =
    quiet &&
    !last &&
    !offers.length &&
    acts.length > 0 &&
    acts.every((item) => item.kind === "ice");
  const rows = (items: StreamItem[]) =>
    items.map((item) => (
      <StreamRow
        key={streamKey(item)}
        item={item}
        now={now}
        timeZone={data.timeZone}
      />
    ));
  return (
    <div className="player-home">
      {hero ? (
        <div className="player-home__hero">
          <HeroBlock hero={hero} now={now} serverNow={data.now} />
        </div>
      ) : null}
      {hasStream ? (
        <div className="player-home__side">
          <Panel
            className="player-home__stream"
            title={iceOnly ? "Ice times" : "Activity"}
          >
            <ul className="player-rows" aria-label="Activity">
              {rows(urgent)}
              <OfferRows offers={offers} now={now} timeZone={data.timeZone} />
              {rows(rest)}
              {last ? <LastGameRow row={last} now={now} /> : null}
              {quiet ? (
                <li>
                  <Link
                    className="player-more-link"
                    to={playerPaths.schedule}
                    search={scopedSearch({}, guild)}
                  >
                    Schedule
                  </Link>
                </li>
              ) : null}
            </ul>
          </Panel>
        </div>
      ) : quiet ? (
        <Link
          className="button button--secondary"
          to={playerPaths.schedule}
          search={scopedSearch({}, guild)}
        >
          View schedule
        </Link>
      ) : null}
    </div>
  );
}

export function HomePage() {
  const { guild } = useWorkspace();
  const home = useQuery(homeQuery(guild));
  return (
    <PlayerApp title="Home">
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
