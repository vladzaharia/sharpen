import { type Ref, useEffect, useRef, useState } from "react";
import { Empty } from "../../../packages/ui/src";
import { UNDO_MS } from "../../../src/session-state";
import { bookedWork, bookingOutcome } from "../../../src/sharpening/work";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, type EventRoster } from "../../client";
import { canRetainWork } from "../../event-reservations";
import { priorWork } from "../../player";
import { serverNowMs } from "../../server-clock";
import { type Leaving, Task } from "../../shell/side";
import { Failure, Pending } from "../../ui";
import { SignIn, useWorkspace } from "../../workspace";
import { type Attempt, type PairSet, walkedOf } from "./jobs";
import { PairPage, saidOf, type Ways } from "./pair-page";
import { Said } from "./pair-parts";
import { usePairWays } from "./pair-ways";
import { type Trouble, unreadPair } from "./pair-work";
import { useWorkProfile } from "./player-query";
import { CorrectTask, type Receipt, ReceiptTask } from "./receipt";
import { GrindPlans } from "./work-tours";

/** Everything about one player’s pair: to be sharpened, its receipt, or the receipt’s correction. */
export function PairWork({
  player,
  name: listed,
  event,
  draft: kept,
  tries,
  keep: keepIt,
  behind = false,
  late = false,
  stop,
  onDenied,
  quiet,
  leaving,
  ...ways
}: Ways & {
  player: string;
  /** What to call the player until the read is back. */
  name?: string;
  /** Without one it is a Walk-in outside every session. */
  event?: EventRoster;
  /** The draft it shares with the bench. */
  draft?: PairSet;
  tries?: Map<string, Attempt>;
  keep?: (draft: PairSet) => void;
  /** The bench beside it has the same pair open, with its own button to record it. */
  behind?: boolean;
  late?: boolean;
  /** Nothing can be recorded at all: the session closed, or its list could not be read. */
  stop?: Trouble;
  onDenied?: () => void;
  leaving?: Ref<Leaving>;
}) {
  const { guild } = useWorkspace();
  const work = useWorkProfile(guild, player, event);
  const { profile: read, selected } = work;
  const context = read.data;
  const [page, setPage] = useState<"receipt" | "correct" | "again">(
    late ? "correct" : "receipt",
  );
  const [own, setOwn] = useState<PairSet>({});
  const denied =
    (context && !work.authorized) ||
    (read.error instanceof ApiError && [401, 403].includes(read.error.status));
  const told = useRef(false);
  useEffect(() => {
    if (!denied || told.current) return;
    told.current = true;
    onDenied?.();
  }, [denied, onDenied]);
  const slot = useRef(selected?.slot);
  const gone = slot.current !== undefined && selected?.slot !== slot.current;
  const { onClose } = ways;
  const after = usePairWays(player, event);
  // Nothing is read of a player for a session that was cancelled: its list has the record.
  if (event?.status === "cancelled")
    return <CalledOff event={event} player={player} onClose={onClose} />;
  if (denied || !context || !canRetainWork(read.error))
    return (
      <Task
        title={listed ?? "Pair"}
        className={`grind-pair${denied ? " grind-pair--said" : ""}`}
        onClose={onClose}
        footer={
          denied && (
            <>
              <Said>Sharpening access required</Said>
              <SignIn />
            </>
          )
        }
      >
        {/* Refused or unread: nothing of the bench underneath is offered over it. */}
        {(denied || read.error) && <GrindPlans />}
        {denied ? null : read.error ? (
          <Failure
            error={unreadPair(read.error)}
            retry={() => void read.refetch()}
          />
        ) : (
          <Pending />
        )}
      </Task>
    );
  const { profile } = context;
  const { name, number } = profile.person;
  const zone = event?.timeZone ?? context.timeZone ?? DEFAULT_TIMEZONE;
  const walked = event && !work.booking ? walkedOf(event, player) : undefined;
  const receipt =
    page === "again" || gone
      ? undefined
      : (priorWork(
          profile,
          event ? { kind: "event", id: event.id } : { kind: "adhoc" },
          zone,
          context.serverClock,
        ) ??
        // Once the session is over, one not sharpened is only corrected.
        (walked && !walked.sharpened && !event?.workOpen
          ? {
              description: "",
              completedAt: walked.completedAt,
              booked: undefined,
              outcome: "not-sharpened" as const,
              actual: undefined,
              passes: undefined,
              pairs: undefined,
              usage: 0,
            }
          : undefined));
  const mine = event && [...event.reservations, ...event.walkIns];
  const listedPair = mine?.find(({ user_id }) => user_id === player);
  const note = listedPair?.note ?? "";
  if (!receipt)
    return (
      <PairPage
        key={`${selected?.slot}:${page}`}
        {...ways}
        quiet={quiet}
        work={work}
        context={context}
        player={player}
        event={event}
        name={name}
        note={note}
        lastNote={mine?.find(({ user_id }) => user_id === player)?.last_note}
        zone={zone}
        gone={gone}
        stop={stop}
        behind={behind}
        draft={kept ?? own}
        tries={tries}
        keep={keepIt ?? setOwn}
        held={!!keepIt}
        leaving={leaving}
      />
    );
  const shown = {
    receipt,
    number,
    letter: listedPair?.letter,
    name,
    zone,
    session: !!event,
  };
  if (page === "correct" && (work.booking || walked) && event)
    return (
      <CorrectTask
        {...shown}
        quiet={quiet}
        work={work}
        context={context}
        player={player}
        event={event}
        note={note}
        late={late}
        stop={stop}
        onBack={() => setPage("receipt")}
        onDone={(outcome) => {
          setPage("receipt");
          ways.onDone("corrected", saidOf(outcome), name);
        }}
      />
    );
  return (
    <ReceiptTask
      quiet={quiet}
      {...shown}
      note={note}
      tour={{ player, event: event?.id, slot: work.booking?.slot }}
      walked={!!walked}
      onClose={onClose}
      onNext={ways.onNext}
      undoing={after.busy}
      onUndo={
        event?.workOpen &&
        serverNowMs(context.serverClock) - receipt.completedAt < UNDO_MS
          ? () => after.undo(receipt.completedAt, () => setPage("correct"))
          : undefined
      }
      onCorrect={
        (work.booking || walked) && event ? () => setPage("correct") : undefined
      }
      onAgain={event ? undefined : () => setPage("again")}
    />
  );
}

/** A pair of a session that was cancelled: what was recorded of it, if anything was. */
function CalledOff({
  event,
  player,
  onClose,
}: {
  event: EventRoster;
  player: string;
  onClose: () => void;
}) {
  const mine = ({ user_id }: { user_id: string }) => user_id === player;
  const booked = event.reservations.find(mine);
  const cut = event.walkups.find(mine);
  const left = event.walkIns.find(mine);
  const pair = booked ?? cut ?? left;
  const outcome = cut
    ? "sharpened"
    : booked
      ? bookingOutcome(booked)
      : left && bookingOutcome(left);
  const completedAt = cut ? cut.created_at : (booked ?? left)?.completed_at;
  const work = booked && bookedWork(booked);
  if (!pair || !outcome || !completedAt)
    return (
      <Task
        title={pair?.name ?? "Pair"}
        className="grind-pair"
        onClose={onClose}
      >
        <GrindPlans />
        <Empty>Session cancelled</Empty>
      </Task>
    );
  const sharpened = outcome === "sharpened";
  const receipt: Receipt = {
    description: event.description,
    completedAt,
    booked: booked?.hollow_id,
    outcome: sharpened ? "sharpened" : "not-sharpened",
    actual: sharpened
      ? (cut?.hollow_id ?? booked?.actual_hollow_id ?? booked?.hollow_id)
      : undefined,
    passes: sharpened ? (cut?.passes_per_blade ?? work?.passes) : undefined,
    pairs: sharpened ? work?.pairs : undefined,
    usage: sharpened ? (cut?.cycles ?? work?.cycles ?? null) : 0,
  };
  return (
    <ReceiptTask
      receipt={receipt}
      name={pair.name}
      number={pair.number}
      zone={event.timeZone}
      session
      note={(booked ?? left)?.note}
      tour={{ player, event: event.id, slot: booked?.slot }}
      walked={!booked}
      onClose={onClose}
    />
  );
}
