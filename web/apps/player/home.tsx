import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChartNoAxesColumn, DoorOpen, Shirt, Timer } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { GAME_STATS, NO_GOALIE } from "../../../src/copy";
import {
  AnswerControl,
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
import { Badge, Button, Empty, Failure, Panel } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  type AnswerStatus,
  type Hero,
  homeQuery,
  meQuery,
  type PlayerHome,
  type StreamItem,
} from "./api";
import { PlayerApp } from "./app";
import {
  ANSWER_OPTIONS,
  clock,
  dateShort,
  LastGameRow,
  myLineWords,
  OfferRow,
  opponentTeam,
  ownTeam,
  PlayerLoading,
  plural,
  Reconfirm,
  relativeDay,
  StreamRow,
  TimeChangedBadge,
  useAnswerer,
  useNow,
  waitlistWords,
} from "./shared";
import "./css/home.css";

const RESULT_CHIRP = {
  win: "One loud room.",
  loss: "Short memory.",
  tie: "A point each, no celly.",
} as const;

/** "3:45" or "1:05:09" until puck drop. */
function countdown(seconds: number) {
  const left = Math.max(0, seconds);
  const hours = Math.floor(left / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  const rest = left % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours
    ? `${hours}:${two(minutes)}:${two(rest)}`
    : `${minutes}:${two(rest)}`;
}

function splitClock(text: string) {
  const [time = "", period = "PM"] = text.split(" ");
  return { time, period: period === "AM" ? ("AM" as const) : ("PM" as const) };
}

/** True from the desktop width on, where the sub ask moves under the hero. */
function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia("(min-width: 64rem)");
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia("(min-width: 64rem)").matches,
    () => false,
  );
}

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
    <div className={`player-lineup__row ${motionClass.enter}`}>
      <span className="player-lineup__who">
        <span className="player-lineup__label">In goal</span>
        <b>{goalie.name}</b>
      </span>
      {goalie.numeral ? (
        <span className={`player-lineup__disc ${motionClass.pop}`}>
          <JerseyDisc number={goalie.numeral} size={24} />
        </span>
      ) : null}
    </div>
  );
}

/** The ice card: answer, headcount, my spot, running late, and the receipt of a saved answer. */
function IceCard({ hero, now }: { hero: Hero; now: number }) {
  const row = hero.game;
  const { value, busy, receipt, answer, runningLate, dialog } =
    useAnswerer(row);
  const counts = hero.counts;
  const skaters = counts?.skaters;
  const noGoalie = counts ? counts.goalies.in === 0 : false;
  const day = hero.stage === "day";
  const waitlist = waitlistWords(row);
  const lineup = hero.lineup ?? null;
  const dutyLine = dutyFact(row);
  const lateButton =
    day && value === "in" ? (
      <Button
        disabled={busy === "running-late" || row.mine?.late === true}
        onClick={() => void runningLate()}
      >
        Running late
      </Button>
    ) : null;
  const full =
    skaters?.max != null && skaters.in >= skaters.max && skaters.max > 0;
  const chirp = receipt
    ? `${receipt.fact} ${receipt.chirp}`
    : waitlist
      ? "Bag by the door."
      : full
        ? "Short shifts."
        : noGoalie
          ? "Open crease."
          : null;
  const receiptNode = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (receipt && receiptNode.current) play(receiptNode.current, "receipt");
  }, [receipt]);
  return (
    <section className="player-ice" aria-label="Your answer">
      {hero.stage === "started" ? null : (
        <fieldset className="player-answer" disabled={busy !== null}>
          <AnswerControl
            label="Your answer"
            options={ANSWER_OPTIONS}
            value={value}
            onChange={(next) => void answer(next as AnswerStatus)}
          />
        </fieldset>
      )}
      {row.reconfirm ? <Reconfirm row={row} /> : null}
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
      {dutyLine ? <p className="player-count">{dutyLine}</p> : null}
      {row.spot || lineup ? (
        <div className="player-lineup">
          <div className={`player-lineup__row ${motionClass.enter}`}>
            <span className="player-lineup__who">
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
      {chirp ? (
        <p className="player-chirp" ref={receiptNode} aria-live="polite">
          {chirp}
        </p>
      ) : null}
      <span hidden data-now={now} />
      {dialog}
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
        <li className="player-lineup__chirp">
          <p className="player-chirp">
            <b>{duty}</b>
            {duty.startsWith("All") ? " The room runs itself." : ""}
          </p>
        </li>
      ) : null}
    </ul>
  );
}

/** What the final's score leaves behind: the MVP, my own line, one fact with its chirp, and the stats link. */
function FinalCard({
  row,
  outcome,
}: {
  row: Hero["game"];
  outcome: "win" | "loss" | "tie" | null;
}) {
  const { guild } = useWorkspace();
  const me = useQuery({ ...meQuery(guild), retry: false });
  const line = row.myLine ?? null;
  const words = myLineWords(line);
  const mvp = row.result?.mvp ?? null;
  const numeral = me.data?.numeral;
  const outcomeChirp = outcome ? RESULT_CHIRP[outcome] : "";
  const [fact, chirp] = !line
    ? ["", outcomeChirp]
    : line.goalie
      ? line.goalsAgainst === 0 && line.saves > 0
        ? ["Shutout.", "Nothing got past the pads."]
        : [`${plural(line.saves, "save")}.`, outcomeChirp]
      : line.points > 0
        ? [`${plural(line.points, "point")}.`, "Ice the legs."]
        : ["No points.", "The shots were honest."];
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
        {fact || chirp ? (
          <p className="player-chirp">
            {fact ? <b>{fact}</b> : null} {chirp}
          </p>
        ) : (
          <span />
        )}
        <Link
          className="button button--secondary"
          to={playerPaths.game}
          params={{ gameId: row.id }}
          search={scopedSearch({}, guild)}
        >
          <ChartNoAxesColumn size={17} aria-hidden /> {GAME_STATS}
        </Link>
      </div>
      {row.mark ? (
        <Badge tone="error" fill="danger">
          {row.mark}
        </Badge>
      ) : null}
    </div>
  );
}

function HeroBlock({ hero, now }: { hero: Hero; now: number }) {
  const row = hero.game;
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
  const outcome =
    result && result.goalsFor !== null && result.goalsAgainst !== null
      ? result.goalsFor > result.goalsAgainst
        ? "win"
        : result.goalsFor < result.goalsAgainst
          ? "loss"
          : "tie"
      : null;
  if (final) {
    return (
      <section className="player-hero">
        <GameHero
          left={left}
          right={right}
          top={{ text: `Final · ${dateShort(row.startsAt, zone)}` }}
          rink={row.place || undefined}
        >
          <SegmentScore
            home={result?.goalsFor ?? 0}
            away={result?.goalsAgainst ?? 0}
          />
        </GameHero>
        <FinalCard row={row} outcome={outcome} />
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
  const until = row.startsAt - now;
  return (
    <section className="player-hero">
      <GameHero
        left={left}
        right={right}
        top={{ text: topText }}
        rink={row.place || undefined}
        under={
          row.previousStartsAt ? (
            <span className="player-moved">
              <TimeChangedBadge />
              <s>was {clock(row.previousStartsAt, zone)}</s>
            </span>
          ) : hero.stage === "day" && until > 0 ? (
            <span className="player-until">
              <Timer aria-hidden /> Puck drop in {countdown(until)}
            </span>
          ) : undefined
        }
      >
        <SegmentTime time={time} period={period} />
      </GameHero>
      {facts.length ? <FactsRow items={facts} /> : null}
      {hero.stage === "started" && hero.lineup ? (
        <StartedCard hero={hero} />
      ) : (
        <IceCard hero={hero} now={now} />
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
  const now = useNow(data.now, 1000);
  const wide = useWide();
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
  // From the desktop width the sub ask sits under the hero, the rest of the week beside it.
  const asks = wide ? acts.filter((item) => item.kind === "ask") : [];
  const week = wide ? acts.filter((item) => item.kind !== "ask") : acts;
  const urgent = week.filter((item) => item.actBy !== null);
  const rest = week.filter((item) => item.actBy === null);
  const offers = data.sharpening;
  const last = hero?.stage === "final" ? null : data.lastGame;
  const empty = !hero && !acts.length && !offers.length && !last;
  if (empty) return <Empty>No games yet. Fresh ice.</Empty>;
  const quiet = !hero || hero.stage === "far";
  const iceOnly =
    quiet &&
    !asks.length &&
    urgent.length === 0 &&
    offers.length === 0 &&
    rest.some((item) => item.kind === "ice");
  const hasStream =
    urgent.length + rest.length + offers.length + (last ? 1 : 0) > 0;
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
      <div className="player-home__hero">
        {hero ? <HeroBlock hero={hero} now={now} /> : null}
        {!hero || hero.stage === "far" ? (
          <p className="player-chirp">
            No games this week. Stickhandle in the kitchen.
          </p>
        ) : null}
        {asks.length ? (
          <Panel>
            <ul className="player-rows" aria-label="Sub ask">
              {rows(asks)}
            </ul>
          </Panel>
        ) : null}
      </div>
      {hasStream || quiet ? (
        <div className="player-home__side">
          {iceOnly ? <h2 className="player-home__heading">Ice times</h2> : null}
          <Panel className="player-home__stream">
            <ul className="player-rows" aria-label="Next 7 days">
              {rows(urgent)}
              {offers.map((offer) => (
                <OfferRow
                  key={offer.sessionId}
                  offer={offer}
                  now={now}
                  timeZone={data.timeZone}
                />
              ))}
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
        <HomeBody data={home.data} />
      )}
    </PlayerApp>
  );
}
