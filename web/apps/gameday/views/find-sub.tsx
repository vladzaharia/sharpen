import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { findWho, NO_SUB_GAME, SOMEONE_ELSE } from "../../../../src/copy";
import { subWindowOpen } from "../../../../src/core/sub-window";
import { slotKind } from "../../../../src/team/lineup-slots";
import { type ServerClock, serverNowMs } from "../../../session-clock";
import { Task } from "../../../shell/side";
import { useTourPlan } from "../../../tour/context";
import { Empty, Failure, Pending } from "../../../ui";
import { usePageChange } from "../../../use-page-search";
import { scopedSearch } from "../../../workspace";
import { gameKey, readFailure, useGameRead } from "../data";
import { PutIn } from "../day/put-in";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure, ToHome } from "../home";
import { openGoal, placementChanges } from "../jobs";
import {
  lineupBlocked,
  lineupConflicted,
  useSendInOrder,
} from "../lineup-send";
import type { Game } from "../ops";
import { PickMate } from "../pick-mate";
import { useRallyQueues } from "../queues";
import { useGameTime } from "../steps";
import {
  askWindow,
  HeldNotice,
  UnclaimedSubs,
  useAskClock,
} from "../sub-parts";
import {
  type AskLine,
  type Candidate,
  type Mate,
  type SubsRead,
  useSubGame,
  useSubsRead,
} from "../sub-queue";

import { type AskMode, AskTask, NO_FACT } from "./ask-task";
import type { Dress } from "./team-field";

export const title = "Find sub";

/** A person's own numeral: the lists carry it, a candidate does not. */
const numerals = (read: SubsRead) =>
  new Map<string, string>(
    [...read.list, ...read.addable].map((who) => [who.personId, who.numeral]),
  );

/** Ask for a sub for one seat of a game: everyone at once, or one at a time. Shows who was asked and how each answered. */
export function FindSubPanel({
  guild,
  team,
  dress,
  gameId,
  startsAt,
  serverClock,
  kind,
  position,
  placement,
  lineupEnabled = true,
  goalieVacancy,
  order,
  onOrder,
  onClose,
  lead,
}: {
  /** The side keeps the view in its path; on a page it is a search field. */
  order?: boolean;
  onOrder?: (order: boolean) => void;
  guild: string;
  team: string;
  /** The colors of the team, where they are known. */
  dress?: Dress;
  gameId: string;
  startsAt: number;
  serverClock?: ServerClock;
  kind: "skater" | "goalie";
  position: string | null;
  onClose: () => void;
  /** What stands over the sheet's own content. */
  lead?: ReactNode;
  placement?: (personId: string) => ReactNode;
  lineupEnabled?: boolean;
  goalieVacancy?: boolean;
}) {
  const scope = useSearch({ strict: false });
  const online = useOnline();
  const read = useSubsRead(guild, team, gameId);
  const { subs: queue } = useRallyQueues();
  const mode: AskMode = (order ?? scope.order === "list") ? "order" : "all";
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
  const filledAsk = asks.findLast((ask) => ask.state === "filled");
  const live = asks.find((ask) => ask.state === "asking");
  const last = asks.at(-1);
  /** The yes that was passed over. The next one shows again. */
  const [passed, setPassed] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [added, setAdded] = useState<Mate[]>([]);
  const [ahead, setAhead] = useState<string>();
  const accepted = live || filledAsk?.askId === passed ? undefined : filledAsk;
  const ended =
    !accepted && !live && last && last.state !== "filled" ? last : null;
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
  const taken = filledAsk?.acceptedBy?.personId;
  const extra: Candidate[] = added.map((who) => ({
    personId: who.personId,
    name: who.name,
    source: "server",
    position: position ?? who.positions[0] ?? null,
    clash: false,
    off: false,
  }));
  const line = [
    ...extra,
    ...pool.filter(
      (who) =>
        !who.off &&
        !who.out &&
        who.personId !== taken &&
        !extra.some((one) => one.personId === who.personId),
    ),
  ];
  const askable = [
    ...line.filter((who) => who.personId === ahead),
    ...line.filter((who) => who.personId !== ahead),
  ];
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
      ((payload.action === "ask-stop" || payload.action === "ask-reply") &&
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
  useTourPlan(
    "rallyGoalie",
    canAsk
      ? {
          subject: `${gameId}:${mode}`,
          steps: [
            "gd-goalie-options",
            mode === "order" ? "gd-goalie-order" : "gd-goalie-mode",
          ],
        }
      : { steps: [] },
  );

  // Read by the page or by the action below; here it is only looked at.
  const seen = useQuery<Game>({
    queryKey: gameKey(guild, gameId),
    enabled: false,
  });

  const surface = (children: ReactNode) => (
    <Task
      title={findWho(kind, position)}
      paint="trouble"
      fact={NO_FACT}
      onClose={onClose}
    >
      {lead}
      {children}
    </Task>
  );
  if (read.error || (!read.data && read.isPaused))
    return surface(
      <Failure
        error={readFailure(read.error, online, "Couldn’t load subs")}
        retry={() => void read.refetch()}
      />,
    );
  if (!read.data || !deadline) return surface(<Pending />);

  const zone = read.data.timeZone;
  const { step, until, stops, closed } = deadline;
  const numeral = numerals(read.data);

  const start = (availableOnly = false, ids?: string[]) => {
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
        personIds:
          ids ??
          (availableOnly ? available : askable).map((who) => who.personId),
      })
      .then((ok) => {
        if (!ok) setBusy(false);
      });
  };
  const stop = (ask: AskLine) =>
    void queue.run({ action: "ask-stop", askId: ask.askId });

  /** Were asked and never answered. */
  const silent =
    ended?.askedPeople
      .filter(({ state }) => state === "asked" || state === "no-reply")
      .map(({ personId }) => personId) ?? [];
  const others = read.data.addable.filter(
    (who) =>
      who.personId !== taken &&
      !pool.some((one) => one.personId === who.personId) &&
      !added.some((one) => one.personId === who.personId),
  );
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
      <AcceptedAct
        guild={guild}
        gameId={gameId}
        personId={accepted.acceptedBy.personId}
      >
        <Link
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          to="/apps/gameday/$gameId"
          params={{ gameId }}
          search={{
            ...scopedSearch(scope, guild, { team, tab: "lineup" }),
            side: undefined,
          }}
        >
          {lineupEnabled ? "Review lineup" : "Replies"}
        </Link>
      </AcceptedAct>
    ));
  return (
    <>
      <AskTask
        title={findWho(kind, position)}
        onClose={onClose}
        kind={kind}
        position={position}
        will={kind === "skater" ? (read.data.will ?? undefined) : undefined}
        zone={zone}
        now={now}
        step={step}
        stops={stops}
        until={until}
        closed={closed}
        mode={mode}
        setMode={(to) =>
          onOrder
            ? onOrder(to === "order")
            : update({ order: to === "order" ? "list" : undefined }, true)
        }
        guild={guild}
        team={team}
        dress={dress}
        askable={askable}
        off={pool.filter((who) => who.off || who.out)}
        added={new Set(added.map((who) => who.personId))}
        available={available}
        numeral={numeral}
        asking={asking ?? null}
        accepted={accepted}
        placed={
          lineupEnabled === false ||
          seen.data?.lineupEnabled === false ||
          Boolean(
            seen.data?.roster?.published?.slots.some(
              (one) =>
                one.personId === accepted?.acceptedBy?.personId &&
                !["unplaced", "scratch"].includes(slotKind(one.slot)),
            ),
          )
        }
        ended={ended}
        starting={starting}
        stopping={stopping}
        busy={busy}
        tour={Boolean(canAsk)}
        start={start}
        again={silent.length ? () => start(false, silent) : undefined}
        swap={() => setAhead(askable[1]?.personId)}
        someoneElse={
          others.length || accepted
            ? () => (accepted ? setPassed(accepted.askId) : setPicking(true))
            : undefined
        }
        stop={stop}
        said={(ask, personId, reply) =>
          void queue.run({
            action: "ask-reply",
            askId: ask.askId,
            personId,
            reply,
          })
        }
        unsaid={(personId) =>
          !online ||
          payloads.some(
            (payload) =>
              payload.action === "ask-reply" && payload.personId === personId,
          )
        }
        next={next}
      >
        {held}
      </AskTask>
      {picking && (
        <Task
          title={SOMEONE_ELSE}
          paint="trouble"
          onClose={() => setPicking(false)}
        >
          <PickMate
            people={others}
            label={SOMEONE_ELSE}
            onPick={(who) => {
              setAdded((was) => [who, ...was]);
              setAhead(who.personId);
              setPicking(false);
            }}
          />
        </Task>
      )}
    </>
  );
}

/** An accepted goalie goes in from here as from Next; anyone else, by the lineup. */
function AcceptedAct(props: {
  guild: string;
  gameId: string;
  personId: string;
  children: ReactNode;
}) {
  const game = useGameRead(props.guild, props.gameId).data;
  return game ? <PutInAct {...props} game={game} /> : props.children;
}

function PutInAct({
  guild,
  game,
  personId,
  children,
}: {
  guild: string;
  game: Game;
  personId: string;
  children: ReactNode;
}) {
  const online = useOnline();
  const { lineupOpen } = useGameTime(game);
  const { offline, conflicts } = useRallyQueues().game;
  const sendInOrder = useSendInOrder(guild);
  const placement = placementChanges(game).find(
    (change) => change.personId === personId,
  );
  const goal = openGoal(game);
  const offered =
    placement?.kind === "goalie" &&
    placement.slot?.startsWith("UN") &&
    goal &&
    !lineupConflicted(conflicts, game.id);
  return offered ? (
    <PutIn
      game={game}
      person={placement}
      to={goal.slot}
      send={sendInOrder}
      blocked={lineupBlocked({
        online,
        lineupOpen,
        ops: offline.ops.filter(
          ({ payload }) => (payload as { gameId?: string }).gameId === game.id,
        ),
        conflicts: [],
      })}
    />
  ) : (
    children
  );
}

/** At its own address the task stands over Next. */
export default function FindSub({
  team,
  guild,
  game: named,
  kind,
  position: seat,
  order,
  onOrder,
  onClose: close,
}: Pick<ViewProps, "team" | "guild"> & {
  /** The game asked for. Without one, the team's next. */
  game?: string;
  kind: "skater" | "goalie";
  position: string | null;
  order: boolean;
  onOrder: (order: boolean) => void;
  onClose: () => void;
}) {
  const online = useOnline();
  const near = useSubGame(guild, team.id);
  const gameId = named ?? near.game?.id ?? null;
  const listed = [
    near.home.data?.today,
    ...(near.home.data?.upcoming ?? []),
    ...(near.home.data?.calledOff ?? []),
    ...(near.home.data?.played ?? []),
  ].find((game) => game?.id === gameId);
  const outside = Boolean(
    named && near.home.data && !listed && !near.home.error,
  );
  const detail = useGameRead(guild, outside ? named : undefined, false, true);
  const startsAt =
    listed?.startsAt ??
    (outside && detail.data?.teamId === team.id
      ? detail.data.startsAt
      : undefined);
  const position = kind === "skater" ? seat : null;
  const read = outside ? detail : near.home;
  const alone = (children: ReactNode) => (
    <Task
      title={findWho(kind, position)}
      paint="trouble"
      fact={NO_FACT}
      onClose={close}
    >
      {children}
    </Task>
  );
  if (read.error || (!read.data && read.isPaused))
    return alone(
      <ListFailure
        error={read.error}
        online={online}
        retry={() => void read.refetch()}
      />,
    );
  if (!read.data) return alone(<Pending />);
  if (!gameId || startsAt === undefined)
    return alone(
      <Empty action={<ToHome team={team.id} />}>
        {named ? "Game not found." : NO_SUB_GAME}
      </Empty>,
    );
  return (
    <FindSubPanel
      key={gameId}
      onClose={close}
      lineupEnabled={
        listed && "standing" in listed
          ? listed.standing.lineupEnabled
          : detail.data?.lineupEnabled
      }
      guild={guild}
      team={team.id}
      dress={team}
      gameId={gameId}
      startsAt={startsAt}
      serverClock={read.data.serverClock}
      kind={kind}
      position={position}
      order={order}
      onOrder={onOrder}
    />
  );
}
