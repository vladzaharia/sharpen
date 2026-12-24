import { type Ref, useEffect, useRef, useState } from "react";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, type EventRoster } from "../../client";
import { canRetainWork } from "../../event-reservations";
import { priorWork } from "../../player";
import { type Leaving, Task } from "../../shell/side";
import { Failure, Pending } from "../../ui";
import { SignIn, useWorkspace } from "../../workspace";
import { type Attempt, type PairSet, walkedOf } from "./jobs";
import { PairPage, saidOf, type Ways } from "./pair-page";
import { Said } from "./pair-parts";
import type { Trouble } from "./pair-work";
import { useWorkProfile } from "./player-query";
import { CorrectTask, ReceiptTask } from "./receipt";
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
  const [fresh, setFresh] = useState(false);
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
          <Failure error={read.error} retry={() => void read.refetch()} />
        ) : (
          <Pending />
        )}
      </Task>
    );
  const { profile } = context;
  const { name, number } = profile.person;
  const zone = event?.timeZone ?? context.timeZone ?? DEFAULT_TIMEZONE;
  const walked =
    event && !work.booking && event.status !== "cancelled"
      ? walkedOf(event, player)
      : undefined;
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
        onDone={(...done) => {
          setFresh(true);
          ways.onDone(...done);
        }}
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
      fresh={quiet && fresh}
      {...shown}
      note={note}
      tour={{ player, event: event?.id, slot: work.booking?.slot }}
      walked={!!walked}
      onClose={onClose}
      onNext={ways.onNext}
      onCorrect={
        (work.booking || walked) && event ? () => setPage("correct") : undefined
      }
      onAgain={event ? undefined : () => setPage("again")}
    />
  );
}
