import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, ChevronDown } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  DUTY_NAMES,
  NO_GOALIE,
  runningLateWords,
  WAITLIST,
} from "../../../src/copy";
import { slotTitle } from "../../../src/team/lineup-slots";
import { JerseyDisc, rinkPositionForSlot, useChangeMotion } from "../../brand";
import { GameFigures } from "../../brand/game-figures";
import {
  PublishedRink,
  type PublishedSlot,
} from "../../brand/published-lineup";
import { rinkPositionName } from "../../brand/rink";
import { ApiError } from "../../client";
import { PLAYER_POLL_MS } from "../../poll";
import { GuideLabel, RinkActions } from "../../rinks/report";
import { playerPaths } from "../../routes";
import { Badge, Button, Empty, Failure, toast } from "../../ui";
import { usePageChange, usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { CalendarTime } from "../calendar/row";
import { PhoneButton } from "../device/phone";
import { AlertReply } from "../device/reply";
import { PlayerCoach } from "../hone/entry";
import { PageSheet } from "../page-actions";
import { RulebookLink } from "../rulebook-link";
import { gameQuery, type PlayerGame, playerKey, type Read } from "./api";
import { PlayerPage, usePlayerIdentity } from "./app";
import { GameExtras } from "./game-extras";
import { useGameBack } from "./game-link";
import { GameReply } from "./game-reply";
import { gameReport, OpponentLines } from "./game-report";
import { useGameTour } from "./game-tour";
import { MatchContent, Matchup, PlayerPlace, useMatchup } from "./matchup";
import {
  answerScope,
  ClashLine,
  currentOffer,
  GameClock,
  GuestGame,
  LateControl,
  OfferRow,
  ordinal,
  PlayerDuties,
  PlayerLoading,
  playerSearch,
  plural,
  Reconfirm,
  SubReply,
  useAnswerer,
  useGameStarted,
  WaitlistLine,
} from "./shared";

const GameGuide = lazy(() => import("../../rinks/game"));
function roomContext(data: Read<PlayerGame>) {
  return {
    guild: data.guildId,
    gameId: data.game.id,
    team: data.game.teamName,
    csrf: data.csrf,
    room: data.room,
    scheduleRoom:
      data.game.guest?.state === "accepted" &&
      (data.lockerRoom ||
        data.game.state === "scheduled" ||
        data.game.state === "started")
        ? data.lockerRoom
        : undefined,
    refresh: [playerKey(data.guildId)],
  };
}

type WhosIn = PlayerGame["whoIsIn"];
type WhosInRow = WhosIn["groups"][number]["rows"][number];

const SKATER_GROUPS = ["C", "W", "D", "any"] as const;
const GROUP_WORDS: Record<string, string> = {
  C: "Centers",
  W: "Wings",
  D: "Defense",
  any: "Skaters",
};
const dutyName = (duty: string) =>
  DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty;

const allRows = (who: WhosIn) => who.groups.flatMap((group) => group.rows);
const rowsOf = (who: WhosIn, ...keys: string[]) =>
  who.groups.filter((group) => keys.includes(group.key)).flatMap((g) => g.rows);

/* My answer, note and running late */

function MyBar({ data, full }: { data: PlayerGame; full: boolean }) {
  const row = data.game;
  const {
    value,
    busy,
    receipt,
    answer,
    fromAlert,
    runningLate,
    onTime,
    dialog,
  } = useAnswerer(row, "inline");
  const receiptNode = useChangeMotion<HTMLParagraphElement>(
    receipt ?? undefined,
    "receipt",
  );
  const open = row.state === "scheduled" || row.state === "started";
  const started = useGameStarted(row, true) || data.hero.stage === "started";
  const late = data.runningLate;
  return (
    <section className="pgame-mine" aria-label="Your answer">
      {open && !started && (
        <AlertReply row={row} disabled={!!busy} respond={fromAlert} />
      )}
      <PlayerPlace
        row={row}
        lineup={data.hero.lineup}
        reply={
          open &&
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
        {!started && late && !row.reconfirm && value === "in" && (
          <LateControl
            row={row}
            busy={busy === "running-late"}
            runningLate={runningLate}
            onTime={onTime}
          />
        )}
      </PlayerPlace>
      {open && !started && <WaitlistLine guide row={row} />}
      {open && !started && row.reconfirm && <Reconfirm guide row={row} />}
      {open && !started ? <ClashLine row={row} /> : null}
      {(!open || started || row.reconfirm) && row.mine?.note && (
        <p className="pgame-line">{row.mine.note}</p>
      )}
      {open && !started && receipt ? (
        <p className="pgame-line" ref={receiptNode} aria-live="polite">
          <b>{receipt}</b>
        </p>
      ) : null}
      {!started && open ? dialog : null}
    </section>
  );
}

/* Who's in */

function Person({
  row,
  meId,
  size = 32,
  place,
  position = false,
  fresh,
}: {
  row: WhosInRow;
  meId: string | undefined;
  size?: 24 | 32 | 40;
  place?: number;
  position?: boolean;
  fresh?: boolean;
}) {
  const { guild } = useWorkspace();
  const me = row.personId === meId;
  const facts = [
    ...(row.duties ?? []).map(dutyName),
    row.sub ? "Sub" : "",
    row.reconfirm ? "Awaiting confirmation" : "",
    row.late ? runningLateWords(row.lateMinutes) : "",
    row.leavesEarly ? "Leaves early" : "",
  ].filter(Boolean);
  return (
    <li
      className={`pgame-person${me ? " pgame-person--me" : ""}`}
      data-fresh={fresh && me ? "" : undefined}
    >
      {place ? (
        <span className="pgame-person__place">{ordinal(place)}</span>
      ) : null}
      <Link
        className="pgame-person__who"
        to={playerPaths.person}
        params={{ personId: row.personId }}
        search={playerSearch(guild)}
      >
        <JerseyDisc
          number={row.numeral}
          size={size}
          variant={me ? "me" : "default"}
        />
        <span className="pgame-person__text">
          <b>{row.name}</b>
          {position && row.position !== "S" ? <i>{row.position}</i> : null}
          {facts.length ? <small>{facts.join(" · ")}</small> : null}
        </span>
      </Link>
    </li>
  );
}

function Goalies({
  data,
  meId,
  fresh,
  summary = false,
}: ReplyListProps & { summary?: boolean }) {
  const who = data.whoIsIn;
  const goalies = rowsOf(who, "goalies");
  const counts = data.hero.counts?.goalies;
  const gap = who.gap;
  const maybe = gap?.maybe
    ? allRows(who).find((row) => row.personId === gap.maybe)
    : null;
  return (
    <div
      className={`pgame-group pgame-group--goalies${gap ? " pgame-group--gap" : ""}`}
    >
      {!(summary && gap) && (
        <h3>
          Goalies{" "}
          <span>
            {counts?.max ? `${counts.in} of ${counts.max}` : goalies.length}
          </span>
        </h3>
      )}
      <ul className="pgame-people">
        {goalies.map((row) => (
          <Person key={row.personId} row={row} meId={meId} fresh={fresh} />
        ))}
        {gap ? (
          <li className="pgame-gap">
            <JerseyDisc number="" size={32} variant="gap" />
            <Badge fill="warning" tone="warning">
              {NO_GOALIE}
            </Badge>
            {gap?.maybeName ? (
              <span>
                Maybe{" "}
                <b>
                  {maybe?.numeral} {gap.maybeName}
                </b>
              </span>
            ) : null}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

type LineupData = NonNullable<PlayerGame["lineup"]>;
type LineupSlot = LineupData["goalies"][number];

function LineupCell({
  slot,
  position,
}: {
  slot: LineupSlot;
  position: boolean;
}) {
  const { guild } = useWorkspace();
  const exact = slot.slot && rinkPositionForSlot(slot.slot);
  const place = exact
    ? exact === "G"
      ? slot.slot === "G1"
        ? "Starter"
        : "Backup"
      : rinkPositionName(exact)
    : position && slot.position;
  return (
    <Link
      className="pgame-lineup__slot"
      to={playerPaths.person}
      params={{ personId: slot.personId }}
      search={playerSearch(guild)}
      aria-current={slot.mine ? "true" : undefined}
    >
      <JerseyDisc
        number={slot.numeral}
        size={32}
        variant={slot.mine ? "me" : "default"}
      />
      <b className="pgame-lineup__name">{slot.name}</b>
      {place ? <i className="pgame-lineup__pos">{place}</i> : null}
    </Link>
  );
}

/** The lineup as the players were told it: the goalies, then each line and pair; my own place marked. */
function Lineup({ lineup }: { lineup: LineupData }) {
  const rows = [
    ...(lineup.goalies.length
      ? [{ label: "Goalie", slots: lineup.goalies, pair: false }]
      : []),
    ...lineup.lines.map((line) => ({
      ...line,
      pair: line.label.startsWith("D"),
    })),
  ];
  return (
    <div className="pgame-lineup">
      {rows.map(({ label, slots, pair }) => {
        const mine = slots.some((slot) => slot.mine);
        return (
          <div
            className={`pgame-lineup__row${mine ? " pgame-lineup__row--me" : ""}`}
            key={label}
          >
            <h3>
              {slots[0]?.slot ? slotTitle(slots[0].slot) : label}
              {mine ? <span>You</span> : null}
            </h3>
            <div
              className={`pgame-lineup__slots${pair ? " pgame-lineup__slots--pair" : ""}${label === "Goalie" ? " pgame-lineup__slots--goalie" : ""}`}
            >
              {slots.map((slot) => (
                <LineupCell
                  key={slot.personId}
                  slot={slot}
                  position={!pair && label !== "Goalie"}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

type ReplyListProps = {
  data: PlayerGame;
  meId?: string;
  fresh: boolean;
};

/** After the scheduled end, show published positions without claiming anyone attended. */
function GameLineup({ lineup, who }: { lineup: LineupData; who?: WhosIn }) {
  const detail = usePageDetail("detail");
  const search = useSearch({ strict: false });
  const change = usePageChange();
  const people = who && new Map(allRows(who).map((row) => [row.personId, row]));
  const title = who ? "Lineup" : "Published lineup";
  const players = [
    ...lineup.goalies,
    ...lineup.lines.flatMap((line) => line.slots),
  ];
  if (!players.length) return null;
  // Older responses know only the unit. Do not infer left and right from array order.
  const slots = players.flatMap((row): PublishedSlot[] => {
    if (!row.slot || !rinkPositionForSlot(row.slot)) return [];
    const person = people?.get(row.personId);
    return [
      {
        slot: row.slot,
        name: row.name,
        number: row.numeral,
        mine: row.mine,
        runningLate: person?.late,
        lateMinutes: person?.lateMinutes,
      },
    ];
  });
  return (
    <section className="pgame-published" aria-label={title}>
      <div className="pgame-head">
        <h2>{title}</h2>
        {who && <span>Published</span>}
      </div>
      {slots.length === players.length ? (
        <>
          <PublishedRink
            slots={slots}
            openGoal={!!who?.gap}
            selection={{
              line: search.line ? Number(search.line) : undefined,
              choose: (line) => change({ line: String(line) }),
            }}
          />
          <div className="pgame-head">
            {who && <span>{plural(who.header.skaters.in, "skater")}</span>}
            <Button
              variant="quiet"
              aria-haspopup="dialog"
              onClick={() => detail.open("lineup")}
            >
              Full lineup <ArrowUpRight aria-hidden />
            </Button>
          </div>
          {detail.value === "lineup" && (
            <PageSheet title="Full lineup" onClose={detail.close}>
              <Lineup lineup={lineup} />
            </PageSheet>
          )}
        </>
      ) : (
        <Lineup lineup={lineup} />
      )}
    </section>
  );
}

function ReplyList({ data, meId, fresh }: ReplyListProps) {
  const who = data.whoIsIn;
  return (
    <div className="pgame-sheet">
      <Goalies data={data} meId={meId} fresh={fresh} />
      {SKATER_GROUPS.map((key) => {
        const rows = rowsOf(who, key);
        return rows.length ? (
          <div className="pgame-group" key={key}>
            <h3>
              {GROUP_WORDS[key]} <span>{rows.length}</span>
            </h3>
            <ul className="pgame-people">
              {rows.map((row) => (
                <Person
                  key={row.personId}
                  row={row}
                  meId={meId}
                  fresh={fresh}
                />
              ))}
            </ul>
          </div>
        ) : null;
      })}
      <Bench who={who} meId={meId} />
    </div>
  );
}

function Replies({
  data,
  meId,
  fresh,
  team,
}: ReplyListProps & { team: boolean }) {
  const detail = usePageDetail("detail");
  const who = data.whoIsIn;
  const counts = data.hero.counts;
  const skaters = counts?.skaters ?? who.header.skaters;
  const goalies = counts?.goalies.in ?? who.header.goalies;
  const waitlist = counts
    ? counts.waitlist.skaters + counts.waitlist.goalies
    : rowsOf(who, "waitlist", "goalieWaitlist").length;
  const noReply = rowsOf(who, "none").length;
  const capacity =
    skaters.max && skaters.max > 0
      ? skaters.in >= skaters.max
        ? "Full bench"
        : `${plural(skaters.max - skaters.in, "skater spot")} open`
      : "";
  const facts = [
    capacity,
    team && waitlist && `${waitlist} on the waitlist`,
    team && noReply && `${noReply} with no reply`,
  ].filter(Boolean);
  const names = team && allRows(who).length > 0;
  const rinkHasGap =
    !!who.gap &&
    data.lineup?.lines.some((line) =>
      line.slots.some((row) => row.slot && rinkPositionForSlot(row.slot)),
    );
  return (
    <section className="pgame-replies">
      <div
        className="pgame-head"
        data-tour={team ? "player-game-replies" : undefined}
        data-tour-control={team ? (names ? "button" : "h2") : undefined}
      >
        <h2>Who's in</h2>
        {names && (
          <Button
            variant="quiet"
            aria-haspopup="dialog"
            onClick={() => detail.open("replies")}
          >
            All replies <ArrowUpRight aria-hidden />
          </Button>
        )}
      </div>
      <GameFigures
        items={[
          { label: "Skaters", value: skaters.in },
          { label: "Goalies", value: goalies },
          ...(team
            ? [
                { label: "Maybe", value: rowsOf(who, "maybe").length },
                { label: "Out", value: rowsOf(who, "out").length },
              ]
            : []),
        ]}
      />
      {!!facts.length && <p className="pgame-line">{facts.join(" · ")}</p>}
      {team &&
        !data.lineup?.goalies.length &&
        !rinkHasGap &&
        (who.gap || goalies > 0) && (
          <Goalies summary data={data} meId={meId} fresh={fresh} />
        )}
      {names && detail.value === "replies" && (
        <PageSheet title="All replies" onClose={detail.close}>
          <ReplyList data={data} meId={meId} fresh={fresh} />
        </PageSheet>
      )}
    </section>
  );
}

function Bench({ who, meId }: { who: WhosIn; meId: string | undefined }) {
  const [showOut, setShowOut] = useState(false);
  const waitlist = who.groups.filter(
    (group) =>
      (group.key === "waitlist" || group.key === "goalieWaitlist") &&
      group.rows.length,
  );
  const maybe = rowsOf(who, "maybe");
  const none = rowsOf(who, "none");
  const out = rowsOf(who, "out");
  if (!waitlist.length && !maybe.length && !none.length && !out.length)
    return null;
  return (
    <div className="pgame-bench">
      {waitlist.map(({ key, rows }) => (
        <div className="pgame-group" key={key}>
          <h3>
            {key === "goalieWaitlist"
              ? "Goalie waitlist"
              : waitlist.length > 1
                ? "Skater waitlist"
                : WAITLIST}{" "}
            <span>{rows.length}</span>
          </h3>
          <ul className="pgame-people">
            {rows.map((row) => (
              <Person
                key={row.personId}
                row={row}
                meId={meId}
                place={row.place}
                position
              />
            ))}
          </ul>
        </div>
      ))}
      {maybe.length ? (
        <div className="pgame-group">
          <h3>
            Maybe <span>{maybe.length}</span>
          </h3>
          <ul className="pgame-people pgame-people--inline">
            {maybe.map((row) => (
              <Person
                key={row.personId}
                row={row}
                meId={meId}
                size={24}
                position
              />
            ))}
          </ul>
        </div>
      ) : null}
      {none.length ? (
        <div className="pgame-group">
          <h3>
            No reply <span>{none.length}</span>
          </h3>
          <ul className="pgame-people pgame-people--list">
            {none.map((row) => (
              <Person key={row.personId} row={row} meId={meId} position />
            ))}
          </ul>
        </div>
      ) : null}
      {out.length ? (
        <div className="pgame-group pgame-group--out">
          <button
            type="button"
            className="pgame-out"
            aria-expanded={showOut}
            onClick={() => setShowOut((was) => !was)}
          >
            <span className="pgame-out__title">
              Out <span>{out.length}</span>
            </span>
            {showOut ? null : (
              <span className="pgame-out__names">
                {out
                  .map((row) => `${row.numeral} ${row.name}`.trim())
                  .join(", ")}
              </span>
            )}
            <ChevronDown aria-hidden />
          </button>
          {showOut ? (
            <ul className="pgame-people pgame-people--list">
              {out.map((row) => (
                <Person key={row.personId} row={row} meId={meId} position />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Offer({ data, now }: { data: PlayerGame; now: number }) {
  const offer = data.sharpening;
  if (!offer) return null;
  return (
    <ul className="player-rows pgame-bare" aria-label="Sharpening">
      <OfferRow offer={offer} now={now} timeZone={data.game.timeZone} />
    </ul>
  );
}

function GameBody({
  data,
  back,
}: {
  data: Read<PlayerGame>;
  back: ReturnType<typeof useGameBack>;
}) {
  const { guild } = useWorkspace();
  const me = usePlayerIdentity();
  const meId = me.data?.personId ?? undefined;
  useEffect(() => {
    if (document.activeElement === document.body)
      document.getElementById("player-matchup")?.focus({ preventScroll: true });
  }, []);
  const row = data.game;
  const { state, now } = useMatchup(row, data.hero.stage, {
    expiresAt: data.sharpening?.expiresAt,
  });
  const final = state === "final" || state === "forfeit";
  const cancelled = state === "cancelled" || state === "postponed";
  const active = state === "scheduled" || state === "started";
  const hasOffer = active && currentOffer(data.sharpening, now);
  const who = data.whoIsIn;
  const team = !row.guest && !who.viewerIsSub && !data.ask;
  const full = useGameTour({
    row,
    hero: data.hero,
    me: me.data,
    now,
    ask: data.ask,
    roster: team,
    late: data.runningLate,
  });
  const lineup =
    team &&
    data.lineup &&
    (data.lineup.goalies.length || data.lineup.lines.length)
      ? data.lineup
      : null;
  // Without a published lineup, put replies in its place when the other column has content.
  const repliesFirst =
    team &&
    !lineup &&
    !!(data.opponent?.skaters.length || data.duties.length || hasOffer);
  // A move up the waitlist, or onto the bench, is said once and the row lights.
  const place = row.waitlist?.place ?? null;
  const lastPlace = useRef(place);
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const before = lastPlace.current;
    lastPlace.current = place;
    if (!active || before === null || before === place) return;
    if (place === null && row.mine?.status === "in") {
      toast("Moved in.", "success", answerScope(guild, row.id));
      setFresh(true);
    } else if (place !== null && place < before)
      toast(
        `${ordinal(place)} on the waitlist.`,
        "success",
        answerScope(guild, row.id),
      );
  }, [active, place, row.mine?.status, row.id, guild]);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 2400);
    return () => clearTimeout(timer);
  }, [fresh]);

  const replies = active && (
    <Replies data={data} meId={meId} fresh={fresh} team={team} />
  );
  const extras =
    team &&
    data.hero.game.id === row.id &&
    data.hero.game.teamId === row.teamId &&
    (!!data.hero.announcements?.length || !!data.hero.events?.length);
  const report = final && team ? gameReport(data, me.data) : null;
  const published = !cancelled && lineup && (
    <GameLineup lineup={lineup} who={active ? who : undefined} />
  );
  // Keep the selected line mounted when the game ends without a recap.
  const lineupFirst = !extras && !report?.highlights;
  const main =
    active || extras || report?.highlights || (lineupFirst && published);
  const side = active || (!lineupFirst && published) || report?.skaters;
  // A recording can arrive without a published lineup or a box score.
  const coaching = team && !cancelled && (
    <PlayerCoach row={row} ended={now >= row.endsAt} />
  );
  const trip = !data.ask &&
    (active || state === "ended" || state === "final") && (
      <PhoneButton
        gameId={row.id}
        startsAt={row.startsAt}
        returning={!active}
      />
    );
  return (
    <div className="pgame">
      <Matchup
        headingId="player-matchup"
        row={row}
        stage={data.hero.stage}
        lockerRoom={data.lockerRoom}
        jersey={data.jersey}
        rink={data.rink}
        showEnd
      />
      <RinkActions
        context={roomContext(data)}
        rink={data.rink}
        link={
          <Link
            to={playerPaths.game}
            className="button button--secondary"
            params={{ gameId: row.id }}
            search={(current) => ({
              ...current,
              tab: "rink",
              entry: undefined,
              section: undefined,
              topic: undefined,
              detail: undefined,
            })}
          >
            <GuideLabel />
          </Link>
        }
      />
      <CalendarTime
        className="pgame-visitor"
        startsAt={row.startsAt}
        endsAt={row.endsAt}
        timeZone={row.timeZone}
        visitorOnly
      />
      {(main || side) && (
        <MatchContent className="player-columns" personal={team}>
          {main && (
            <div className="pgame-stack">
              {trip}
              {active &&
                (data.ask ? (
                  <SubReply row={row} ask={data.ask} />
                ) : row.guest ? (
                  <GuestGame row={row} />
                ) : (
                  team && <MyBar data={data} full={full} />
                ))}
              {extras && <GameExtras read={data} hero={data.hero} now={now} />}
              {lineupFirst && published}
              {repliesFirst && replies}
              {report?.highlights}
              {coaching}
            </div>
          )}
          {side && (
            <div className="pgame-stack">
              {!lineupFirst && published}
              {active && team && <OpponentLines data={data} />}
              {!repliesFirst && replies}
              {active && team && (
                <PlayerDuties row={row} assignments={data.duties} />
              )}
              {hasOffer && <Offer data={data} now={now} />}
              {report?.skaters}
            </div>
          )}
        </MatchContent>
      )}
      {(team || !active) && (
        <div className="app-content pgame-return">
          {!main && trip}
          {!main && coaching}
          <div className="actions">
            {team && <RulebookLink game />}
            {!active && (
              <Link
                className="button button--quiet"
                to={back.to}
                params={back.params}
                search={back.search}
                replace
                aria-label={`Return to ${back.label}`}
              >
                {back.label} <ArrowRight size={18} aria-hidden />
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function GamePage() {
  const current = useSearch({ strict: false });
  const rink = current.tab === "rink";
  const { guild } = useWorkspace();
  const { gameId } = useParams({ strict: false }) as { gameId?: string };
  const back = useGameBack(gameId);
  const game = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: Boolean(gameId),
    staleTime: 0,
    refetchInterval: PLAYER_POLL_MS,
  });
  const read =
    game.isSuccess &&
    game.isFetchedAfterMount &&
    game.data.guildId === guild &&
    game.data.game.id === gameId
      ? game.data
      : undefined;
  return (
    <PlayerPage
      title={rink ? "Rink guide" : "Game details"}
      back={
        rink && gameId && current.entry !== "venue"
          ? {
              label: "Game details",
              to: playerPaths.game,
              params: { gameId },
              search: {
                ...current,
                tab: undefined,
                section: undefined,
                topic: undefined,
              },
              replace: true,
            }
          : back
      }
      kind={rink ? "own" : game.isError || !gameId ? "low" : "bare"}
      sign="games"
      teamLoading={!read && game.isFetching}
      themeTeamId={read && !read.game.guest ? read.game.teamId : null}
      team={
        read && !read.game.guest
          ? {
              name: read.game.teamName,
              logo: read.game.teamLogo,
              color: read.game.teamColor,
            }
          : undefined
      }
    >
      {!gameId ? (
        <Empty>No game here.</Empty>
      ) : game.isError &&
        game.error instanceof ApiError &&
        game.error.status === 404 ? (
        <Empty
          action={
            <Link
              className="button button--primary"
              to={back.to}
              search={back.search}
              params={back.params}
              replace
            >
              Back to {back.label}
            </Link>
          }
        >
          This game is no longer available.
        </Empty>
      ) : game.isError ||
        game.isPaused ||
        (game.isFetchedAfterMount && !read) ? (
        <Failure
          error={game.error ?? new Error("Game unavailable.")}
          retry={() => void game.refetch()}
        />
      ) : !read ? (
        <PlayerLoading />
      ) : rink ? (
        <Suspense fallback={<PlayerLoading />}>
          <GameGuide
            rink={read.rink ?? ""}
            title={read.game.teamName}
            context={roomContext(read)}
          />
        </Suspense>
      ) : (
        <GameClock value={read.serverClock}>
          <GameBody key={read.game.id} data={read} back={back} />
        </GameClock>
      )}
    </PlayerPage>
  );
}
