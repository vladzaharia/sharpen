import { Link, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import {
  ASK_ALL,
  ASK_ALL_GETS,
  ASK_AWAY,
  ASK_CLASH,
  ASK_CLOSED,
  ASK_MODE_LABEL,
  ASK_NOBODY,
  ASK_ORDER,
  ASK_REQUESTS_OFF,
  ASK_START,
  ASK_STOP,
  askAvailable,
  askedOf,
  askOrderGets,
  askStepWords,
  findWho,
  NO_SUB_GAME,
  ordinal,
  SUB_ACCEPTED,
  SUB_ANSWER,
  SUB_ASK_ENDED,
  SUB_NEXT,
  SUB_NOT_SAVED,
  SUB_SERVER_LIST,
  SUB_SKIPPED,
  SUB_TEAM_LIST,
  SUB_UP_NOW,
  SUB_WAITLIST,
  subUntil,
} from "../../../../src/copy";
import { subWindowOpen } from "../../../../src/core/sub-window";
import { type ServerClock, serverNowMs } from "../../../session-clock";
import { Task } from "../../../shell/side";
import { Segmented } from "../../../team/segmented";
import { useTourPlan } from "../../../tour/context";
import { Badge, Button, Empty, Failure, Pending } from "../../../ui";
import { usePageChange } from "../../../use-page-search";
import { scopedSearch } from "../../../workspace";
import { readFailure, useGameRead } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure, ToHome } from "../home";
import { Jersey } from "../parts";
import { useRallyQueues } from "../queues";
import {
  askingNow,
  askWindow,
  HeldNotice,
  UnclaimedSubs,
  useAskClock,
  whenWords,
} from "../sub-parts";
import {
  type AskedPerson,
  type AskLine,
  type Candidate,
  type Mate,
  type SubsRead,
  useSubGame,
  useSubsRead,
} from "../sub-queue";

import { type AskMode, AskTask } from "./ask-task";

export const title = "Find sub";

const SOURCES = [
  { source: "waitlist", name: SUB_WAITLIST },
  { source: "team", name: SUB_TEAM_LIST },
  { source: "server", name: SUB_SERVER_LIST },
] as const;

/** A person's own numeral: the lists carry it, a candidate does not. */
const numerals = (read: SubsRead) =>
  new Map<string, string>(
    [...read.list, ...read.addable].map((who) => [who.personId, who.numeral]),
  );

/** Ask for a sub for one seat of a game: everyone at once, or one at a time. Shows who was asked and how each answered. */
export function FindSubPanel({
  guild,
  team,
  gameId,
  startsAt,
  serverClock,
  kind,
  position,
  placement,
  lineupEnabled = true,
  goalieVacancy,
  onClose,
}: {
  guild: string;
  team: string;
  gameId: string;
  startsAt: number;
  serverClock?: ServerClock;
  kind: "skater" | "goalie";
  position: string | null;
  onClose?: () => void;
  placement?: (personId: string) => ReactNode;
  lineupEnabled?: boolean;
  goalieVacancy?: boolean;
}) {
  const scope = useSearch({ strict: false });
  const online = useOnline();
  const read = useSubsRead(guild, team, gameId);
  const { subs: queue } = useRallyQueues();
  const mode: AskMode = scope.order === "list" ? "order" : "all";
  const update = usePageChange();
  const [busy, setBusy] = useState(false);
  const { now, sample, startTime } = useAskClock(
    startsAt,
    serverClock,
    read.data,
  );
  const seat = (ask: AskLine) =>
    ask.kind === kind &&
    (kind === "goalie" || (ask.position ?? null) === position);
  const asks = read.data?.asks.filter(seat) ?? [];
  const accepted = asks.findLast((ask) => ask.state === "filled");
  const live = asks.find((ask) => ask.state === "asking");
  const last = asks.at(-1);
  const ended = !accepted && !live && last ? last : null;
  // Once an ask shows, the double-tap guard has done its work.
  useEffect(() => {
    if (live || accepted) setBusy(false);
  }, [live, accepted]);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setBusy(false), 8000);
    return () => clearTimeout(timer);
  }, [busy]);

  const deadline =
    read.data &&
    askWindow(startTime, now, read.data.timeZone, read.data.game?.scheduled);
  const pool =
    read.data?.candidates[kind].flatMap((who) => {
      if (!position || !who.position || who.position === position) return [who];
      return who.alsoAt?.includes(position) &&
        subWindowOpen(who.availableUntil, startTime, now)
        ? [{ ...who, position }]
        : [];
    }) ?? [];
  const askable = pool.filter((who) => !who.off && !who.away);
  const available = askable.filter((who) =>
    subWindowOpen(who.availableUntil, startTime, now),
  );
  const mine = queue.ops.filter((op) => {
    const payload = op.payload as Record<string, unknown>;
    return (
      (payload.action === "ask-start" &&
        payload.game === gameId &&
        payload.kind === kind &&
        (payload.position ?? null) === position) ||
      (payload.action === "ask-stop" &&
        asks.some((ask) => ask.askId === payload.askId))
    );
  });
  const payloads = mine.map((op) => op.payload as Record<string, unknown>);
  const starting = payloads.some((payload) => payload.action === "ask-start");
  const stopping = payloads.some((payload) => payload.action === "ask-stop");
  const goalie =
    kind === "goalie" &&
    goalieVacancy &&
    online &&
    !busy &&
    !mine.length &&
    !read.error &&
    read.data?.game?.scheduled;
  const canAsk =
    goalie &&
    deadline &&
    !deadline.closed &&
    !live &&
    !accepted &&
    askable.length > 0;
  const filled =
    goalie &&
    accepted?.acceptedBy &&
    accepted.askedPeople.some(
      (who) => who.personId === accepted.acceptedBy?.personId,
    );
  const sourceOfFirst = canAsk ? askable[0]?.source : undefined;
  useTourPlan(
    "rallyGoalie",
    filled
      ? {
          subject: `${gameId}:${accepted.askId}`,
          steps: ["gd-goalie-filled"],
          offer: false,
        }
      : canAsk
        ? {
            subject: `${gameId}:${mode}`,
            steps: [
              "gd-goalie-gap",
              "gd-goalie-options",
              mode === "order" ? "gd-goalie-order" : "gd-goalie-mode",
            ],
          }
        : { steps: [] },
  );

  const surface = (children: ReactNode, footer?: ReactNode) =>
    onClose ? (
      <Task title={findWho(kind, position)} paint="trouble" onClose={onClose}>
        {children}
      </Task>
    ) : (
      <section className="player-panel gd-panel gd-find">
        <header className="gd-panel-head">
          <h2 data-tour={canAsk ? "gd-goalie-gap" : undefined}>
            {findWho(kind, position)}
          </h2>
        </header>
        {children}
        {footer && <footer className="gd-find-foot">{footer}</footer>}
      </section>
    );
  if (read.error || (!read.data && read.isPaused))
    return surface(
      <Failure
        error={readFailure(read.error, online)}
        retry={() => void read.refetch()}
      />,
    );
  if (!read.data || !deadline) return surface(<Pending />);

  const zone = read.data.timeZone;
  const { step, until, stops, left, lastTurn, closed } = deadline;
  const shownMode: AskMode = live ? (live.current ? "order" : "all") : mode;
  const numeral = numerals(read.data);

  const start = (availableOnly = false) => {
    if (busy || starting || closed || serverNowMs(sample) >= stops * 1000)
      return;
    setBusy(true);
    void queue
      .run({
        action: "ask-start",
        game: gameId,
        kind,
        ...(position ? { position } : {}),
        mode: availableOnly ? "all" : mode,
        ...(availableOnly ? { availableOnly: true } : {}),
        personIds: (availableOnly ? available : askable).map(
          (who) => who.personId,
        ),
      })
      .then((ok) => {
        if (!ok) setBusy(false);
      });
  };
  const stop = (ask: AskLine) =>
    void queue.run({ action: "ask-stop", askId: ask.askId });

  const asking = closed ? null : live;
  const held = (
    <>
      {queue.legacy && <UnclaimedSubs />}
      <HeldNotice
        ops={mine}
        held={queue.held}
        discard={(ids) => void queue.queue.remove(ids).then(queue.refresh)}
      />
    </>
  );
  const next =
    accepted?.acceptedBy &&
    (placement ? (
      placement(accepted.acceptedBy.personId)
    ) : (
      <Link
        className={
          onClose
            ? buttonClass({ variant: "primary", size: "big", wide: true })
            : "button button--primary"
        }
        to="/apps/gameday/$gameId"
        params={{ gameId }}
        search={scopedSearch(scope, guild, { team, tab: "lineup" })}
      >
        {lineupEnabled ? "Review lineup" : "Replies"}
      </Link>
    ));
  if (onClose)
    return (
      <AskTask
        title={findWho(kind, position)}
        onClose={onClose}
        kind={kind}
        position={position}
        zone={zone}
        now={now}
        step={step}
        stops={stops}
        until={until}
        closed={closed}
        mode={mode}
        setMode={(to) =>
          update({ order: to === "order" ? "list" : undefined }, true)
        }
        pool={pool}
        available={available}
        numeral={numeral}
        asking={asking ?? null}
        accepted={accepted}
        ended={ended}
        starting={starting}
        stopping={stopping}
        busy={busy}
        tour={Boolean(canAsk)}
        start={start}
        stop={stop}
        next={next}
      >
        {held}
      </AskTask>
    );
  return surface(
    <>
      {!accepted && !closed && (
        <div className="gd-find-mode">
          {lastTurn && <strong>Ask by {until}</strong>}
          <Segmented label={ASK_MODE_LABEL} hideLabel fill>
            <Button
              variant={shownMode === "all" ? "primary" : "secondary"}
              data-tour={
                canAsk && mode === "all" ? "gd-goalie-mode" : undefined
              }
              aria-pressed={shownMode === "all"}
              disabled={Boolean(asking) || starting}
              onClick={() => update({ order: undefined })}
            >
              {ASK_ALL}
            </Button>
            <Button
              variant={shownMode === "order" ? "primary" : "secondary"}
              data-tour={
                canAsk && mode === "order" ? "gd-goalie-order" : undefined
              }
              aria-pressed={shownMode === "order"}
              disabled={Boolean(asking) || starting}
              onClick={() => update({ order: "list" })}
            >
              {ASK_ORDER}
            </Button>
          </Segmented>
          <p className="gd-find-gets">
            {shownMode === "all"
              ? `${ASK_ALL_GETS} ${left}`
              : lastTurn || asking
                ? `One at a time. ${left}`
                : askOrderGets(askStepWords(step), until)}
          </p>
        </div>
      )}
      {accepted || asking ? (
        <ul className="player-rows gd-asked">
          <AskRows
            ask={(accepted ?? asking) as AskLine}
            zone={zone}
            now={now}
            numeral={numeral}
          />
        </ul>
      ) : pool.length === 0 ? (
        <Empty>{ASK_NOBODY}</Empty>
      ) : (
        SOURCES.map(({ source, name }) => {
          const group = pool.filter((who) => who.source === source);
          if (!group.length) return null;
          return (
            <div key={source} className="gd-section">
              <h3 className="player-group gd-group">
                <span
                  data-tour={
                    sourceOfFirst === source ? "gd-goalie-options" : undefined
                  }
                >
                  {name}
                </span>
                <span className="gd-count">{group.length}</span>
              </h3>
              <ul className="player-rows">
                {group.map((who) => (
                  <Who
                    key={who.personId}
                    who={who}
                    available={
                      who.availableUntil && available.includes(who)
                        ? subUntil(whenWords(who.availableUntil, zone, now))
                        : undefined
                    }
                    numeral={numeral.get(who.personId) ?? ""}
                    place={
                      mode === "order" && !who.off
                        ? askable.indexOf(who) + 1
                        : 0
                    }
                    numbered={mode === "order"}
                  />
                ))}
              </ul>
            </div>
          );
        })
      )}
      {held}
    </>,
    accepted ? (
      next
    ) : asking ? (
      <>
        <span className="gd-ask-line">
          <strong>{askingNow(asking, stops, zone, now)}</strong>
          <small>{askedOf(asking.asked, asking.of, kind, position)}</small>
        </span>
        <Button
          variant="secondary"
          disabled={stopping}
          onClick={() => stop(asking)}
        >
          {ASK_STOP}
        </Button>
        {stopping && <span className="gd-find-closed">{SUB_NOT_SAVED}</span>}
      </>
    ) : (
      <>
        <Button
          variant="primary"
          disabled={closed || askable.length === 0 || busy || starting}
          onClick={() => start()}
        >
          {ASK_START}
        </Button>
        {mode === "all" &&
          !closed &&
          available.length > 0 &&
          available.length < askable.length && (
            <Button disabled={busy || starting} onClick={() => start(true)}>
              {askAvailable(available.length)}
            </Button>
          )}
        {starting ? (
          <span className="gd-find-closed">{SUB_NOT_SAVED}</span>
        ) : closed ? (
          <span className="gd-find-closed">{ASK_CLOSED}</span>
        ) : ended ? (
          <span className="gd-find-closed">
            <Badge tone="neutral">
              {SUB_ASK_ENDED[ended.state as "stopped" | "ended"]}
            </Badge>{" "}
            {askedOf(ended.asked, ended.of, kind, position)}
          </span>
        ) : null}
      </>
    ),
  );
}

/** Who was asked and how each answered, who is up and who is next, and who was passed over. */
function AskRows({
  ask,
  zone,
  now,
  numeral,
}: {
  ask: AskLine;
  zone: string;
  now: number;
  numeral: Map<string, string>;
}) {
  const answer = (who: AskedPerson) => {
    if (ask.acceptedBy?.personId === who.personId)
      return (
        <span
          className="gd-ask-end"
          data-tour={ask.kind === "goalie" ? "gd-goalie-filled" : undefined}
        >
          <Badge tone="success">{SUB_ACCEPTED}</Badge>
        </span>
      );
    if (
      who.personId === ask.upPersonId &&
      ask.current &&
      ask.current.until > now
    )
      return <span className="gd-ask-end">{SUB_UP_NOW}</span>;
    return (
      <span className="gd-ask-end">
        {SUB_ANSWER[who.state]}
        {who.at ? ` · ${whenWords(who.at, zone, now)}` : ""}
      </span>
    );
  };
  const line = (who: Mate, end: React.ReactNode) => (
    <li
      key={who.personId}
      className="player-row gd-who"
      data-up={
        (who.personId === ask.upPersonId &&
          ask.current &&
          ask.current.until > now) ||
        undefined
      }
    >
      <span className="player-row-label">
        <Jersey number={who.numeral || numeral.get(who.personId)} />
        <span className="player-name">
          <strong>
            {who.name}
            {who.positions[0] && (
              <span className="gd-pos">{who.positions[0]}</span>
            )}
          </strong>
        </span>
      </span>
      {end}
    </li>
  );
  return (
    <>
      {ask.askedPeople.map((who) => line(who, answer(who)))}
      {ask.next.map((who, at) =>
        line(
          who,
          at === 0 ? <span className="gd-ask-end">{SUB_NEXT}</span> : null,
        ),
      )}
      {ask.skipped.map((who) =>
        line(who, <span className="gd-ask-end">{SUB_SKIPPED}</span>),
      )}
    </>
  );
}

function Who({
  who,
  available,
  numeral,
  place,
  numbered,
}: {
  who: Candidate;
  available?: string;
  numeral: string;
  place: number;
  numbered: boolean;
}) {
  return (
    <li className="player-row gd-who" data-off={who.off || undefined}>
      {numbered && (
        <span className="gd-who-place" aria-hidden={!place}>
          {place ? ordinal(place) : ""}
        </span>
      )}
      <span className="player-row-label">
        <Jersey number={numeral} />
        <span className="player-name">
          <strong>
            {who.name}
            {who.position && <span className="gd-pos">{who.position}</span>}
          </strong>
          {available && <small>{available}</small>}
        </span>
      </span>
      {(who.off || who.clash || who.away) && (
        <span className="gd-marks">
          {who.away && <Badge tone="neutral">{ASK_AWAY}</Badge>}
          {who.off && <Badge tone="neutral">{ASK_REQUESTS_OFF}</Badge>}
          {who.clash && <Badge tone="warning">{ASK_CLASH}</Badge>}
        </span>
      )}
    </li>
  );
}

/** The page for a seat that is not the goalie's: opened from an open skater seat in the lineup. */
export default function FindSub({ team, guild }: ViewProps) {
  const search = useSearch({ strict: false }) as {
    game?: string;
    kind?: string;
    position?: string;
  };
  const online = useOnline();
  const near = useSubGame(guild, team.id);
  const gameId = search.game ?? near.game?.id ?? null;
  const listed = [
    near.home.data?.today,
    ...(near.home.data?.upcoming ?? []),
    ...(near.home.data?.calledOff ?? []),
    ...(near.home.data?.played ?? []),
  ].find((game) => game?.id === gameId);
  const outside = Boolean(
    search.game && near.home.data && !listed && !near.home.error,
  );
  const detail = useGameRead(guild, outside ? search.game : undefined);
  const startsAt =
    listed?.startsAt ??
    (outside && detail.data?.teamId === team.id
      ? detail.data.startsAt
      : undefined);
  const kind = search.kind === "goalie" ? "goalie" : "skater";
  const position =
    kind === "skater" && search.position && search.position !== "S"
      ? search.position
      : null;
  const read = outside ? detail : near.home;
  if (read.error || (!read.data && read.isPaused))
    return (
      <ListFailure
        error={read.error}
        online={online}
        retry={() => void read.refetch()}
      />
    );
  if (!read.data) return <Pending />;
  if (!gameId || startsAt === undefined)
    return (
      <Empty action={<ToHome team={team.id} />}>
        {search.game ? "Game not found." : NO_SUB_GAME}
      </Empty>
    );
  return (
    <FindSubPanel
      key={gameId}
      lineupEnabled={
        listed && "standing" in listed
          ? listed.standing.lineupEnabled
          : detail.data?.lineupEnabled
      }
      guild={guild}
      team={team.id}
      gameId={gameId}
      startsAt={startsAt}
      serverClock={read.data.serverClock}
      kind={kind}
      position={position}
    />
  );
}
