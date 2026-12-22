import { useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  Clock3,
  ExternalLink,
  History,
  UserCheck,
  UserMinus,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  Button,
  ConfirmDialog,
  Crest,
  Facts,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { passes as passesWord, WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { clubCrest } from "../../brand";
import { ApiError, type EventRoster, type ProfileContext } from "../../client";
import { canRetainWork } from "../../event-reservations";
import { priorWork } from "../../player";
import { HollowConfirmation } from "../../sharpening";
import { Task } from "../../shell/side";
import { Failure, HollowSelect, Pending, Sheet } from "../../ui";
import { SignIn, scopedSearch, useWorkspace } from "../../workspace";
import { inches } from "./bench/art";
import { type Draft, useNeedsSignal } from "./bench/context";
import { Jot } from "./bench/jot";
import { Way } from "./bench/sessions";
import {
  FixButton,
  HollowTiles,
  NoteField,
  PassStep,
  Said,
} from "./pair-parts";
import { type Trouble, usePairWork, type WorkRead } from "./pair-work";
import { useWorkProfile } from "./player-query";
import { CorrectTask, ReceiptTask } from "./receipt";
import { SelectedTours, WorkTours } from "./work-tours";

export type PairOutcome = "sharpened" | "skipped" | "corrected";
type Ways = {
  onClose: () => void;
  onDone: (
    outcome: PairOutcome,
    said: string,
    name: string,
    completedAt?: number,
  ) => void;
  /** Back to the camera. */
  onNext?: () => void;
  /** Takes a waiting Walk-in off the list. */
  onRemove?: () => Promise<unknown>;
};

/** Everything about one player’s pair: to be sharpened, its receipt, or the receipt’s correction. */
export function PairWork({
  player,
  name: listed,
  event,
  draft: kept,
  keep: keepIt,
  behind = false,
  late = false,
  stop,
  onDenied,
  ...ways
}: Ways & {
  player: string;
  /** What to call the player until the read is back. */
  name?: string;
  /** Without one it is a Walk-in outside every session. */
  event?: EventRoster;
  /** The draft it shares with the bench. */
  draft?: Draft;
  keep?: (draft: Draft) => void;
  /** The bench beside it has the same pair open, with its own button to record it. */
  behind?: boolean;
  late?: boolean;
  /** Nothing can be recorded at all: the session closed, or its list could not be read. */
  stop?: Trouble;
  onDenied?: () => void;
}) {
  const { guild } = useWorkspace();
  const work = useWorkProfile(guild, player, event);
  const { profile: read, selected } = work;
  const context = read.data;
  const [page, setPage] = useState<"receipt" | "correct" | "again">(
    late ? "correct" : "receipt",
  );
  const [own, setOwn] = useState<Draft>({});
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
        className="grind-one"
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
  const receipt =
    page === "again" || gone
      ? undefined
      : priorWork(
          profile,
          event ? { kind: "event", id: event.id } : { kind: "adhoc" },
          zone,
          context.serverClock,
        );
  const mine = event && [...event.reservations, ...event.walkIns];
  const note = mine?.find(({ user_id }) => user_id === player)?.note ?? "";
  if (!receipt)
    return (
      <PairPage
        key={`${selected?.slot}:${page}`}
        {...ways}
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
        keep={keepIt ?? setOwn}
      />
    );
  const shown = { receipt, number, name, zone, session: !!event };
  if (page === "correct" && work.booking && event)
    return (
      <CorrectTask
        {...shown}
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
      {...shown}
      note={note}
      tour={{ player, event: event?.id, slot: work.booking?.slot }}
      onClose={onClose}
      onNext={ways.onNext}
      onCorrect={work.booking && event ? () => setPage("correct") : undefined}
      onAgain={event ? undefined : () => setPage("again")}
    />
  );
}

const saidOf = (outcome: "sharpened" | "skipped") =>
  outcome === "skipped" ? "not sharpened" : "sharpened";

function PairPage({
  work: read,
  context,
  player,
  event,
  name,
  note,
  lastNote,
  zone,
  gone,
  stop,
  behind,
  draft,
  keep,
  onClose,
  onDone,
  onRemove,
}: Ways & {
  work: WorkRead;
  context: ProfileContext;
  player: string;
  event?: EventRoster;
  name: string;
  note: string;
  lastNote?: string | null;
  zone: string;
  gone: boolean;
  stop?: Trouble;
  behind: boolean;
  draft: Draft;
  keep: (draft: Draft) => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const work = usePairWork({
    work: read,
    context,
    player,
    event,
    gone,
    stop,
    draft,
    keep,
    onDone: (outcome, at) => onDone(outcome, saidOf(outcome), name, at),
  });
  const noSignal = useNeedsSignal("Recording a pair needs a signal");
  const [layer, setLayer] = useState<
    "history" | "skip" | "remove" | "changed"
  >();
  const [removing, setRemoving] = useState(false);
  const { profile, hollows } = context;
  const { trouble, busy, locked, booking, pair, at, known } = work;
  const ready = !!booking || known;
  const team = profile.team;
  const time = (seconds: number) =>
    clock(seconds, zone) +
    (zone === Intl.DateTimeFormat().resolvedOptions().timeZone
      ? ""
      : ` ${zoneName(seconds, zone)}`);
  const asked = !work.edited && known && !trouble;
  const finish = () =>
    work.changed ? setLayer("changed") : work.record(false);
  return (
    <Task
      title={name}
      className={`grind-one${behind && asked ? " grind-one--behind" : ""}`}
      fact={<WorkTours />}
      busy={busy}
      onClose={onClose}
      footer={
        trouble ? (
          <>
            <Said>{trouble.said}</Said>
            <FixButton
              trouble={trouble}
              busy={busy}
              blocked={noSignal}
              onBack={onClose}
            />
          </>
        ) : (
          <Button
            variant="primary"
            size="big"
            wide
            data-tour="grind-complete"
            blocked={noSignal}
            disabled={locked || !work.valid || !ready || !work.hollow}
            onClick={finish}
          >
            Sharpened
          </Button>
        )
      }
    >
      <SelectedTours
        player={player}
        event={event?.id}
        slot={booking?.slot}
        completed={booking?.completed_at}
        booked={!!booking}
        ready={ready}
        changed={work.changed}
        blocked={!!trouble}
        canSave={!locked}
      />
      <div className="grind-one__facts" data-tour="grind-identity">
        <Facts
          items={[
            at && booking
              ? {
                  icon: Clock3,
                  text: `Slot ${booking.slot + 1}, ${time(at.slot)}`,
                }
              : {
                  icon: UserPlus,
                  text: event ? WALK_IN : `${WALK_IN}, no session`,
                },
            {
              text: team?.name ?? profile.team_name,
              icon: UserRound,
              sign: team ? (
                <Crest
                  team={clubCrest({
                    name: team.name,
                    logo: team.logo_emoji_id
                      ? `/team-logos/${team.logo_emoji_id}.png`
                      : null,
                    color: team.label_color,
                  })}
                  size={22}
                  decorative
                />
              ) : undefined,
            },
            {
              icon: UserCheck,
              text:
                at && at.arrival !== at.slot && `Arrives ${time(at.arrival)}`,
            },
          ]}
        />
        {lastNote && <Jot>{lastNote}</Jot>}
      </div>
      <section className="grind-one__group" data-tour="grind-requested">
        <HollowTiles catalog={hollows} work={work} />
      </section>
      <section className="grind-one__group grind-one__group--passes">
        <PassStep work={work} />
      </section>
      <Holes work={work} context={context} name={name} zone={zone} />
      {event && (
        <section className="grind-one__group">
          <NoteField work={work} note={note} />
        </section>
      )}
      <Actions className="grind-one__acts">
        <Action
          sign={<History aria-hidden />}
          disabled={!profile.history.length}
          aria-haspopup="dialog"
          onClick={() => setLayer("history")}
        >
          History
        </Action>
        <Way
          to="/profile"
          search={scopedSearch(search, guild, { id: player })}
          sign={ExternalLink}
        >
          Front Office
        </Way>
        {booking && (
          <Action
            sign={<X aria-hidden />}
            disabled={locked || !!noSignal}
            onClick={() => setLayer("skip")}
          >
            Not sharpened
          </Action>
        )}
        {!booking && pair && onRemove && (
          <Action
            sign={<UserMinus aria-hidden />}
            disabled={locked || !!noSignal}
            onClick={() => setLayer("remove")}
          >
            Take off
          </Action>
        )}
      </Actions>
      {layer === "history" && (
        <Sheet title={`${name}’s hollows`} onClose={() => setLayer(undefined)}>
          <RowList label={`${name}’s hollows`} cells={{ lead: true }}>
            {recent(profile.history).map((item) => (
              <ListRow
                key={item.id}
                lead={<CalendarClock aria-hidden />}
                name={dayOf(item.created_at, zone)}
                meta={
                  item.passes_per_blade
                    ? passesWord(item.passes_per_blade)
                    : undefined
                }
                fact={inches(item.hollow_id)}
              />
            ))}
          </RowList>
        </Sheet>
      )}
      {layer === "skip" && (
        <ConfirmDialog
          title="Not sharpened?"
          confirm="Not sharpened"
          cancel="Keep pair"
          busy={busy}
          onConfirm={() => {
            setLayer(undefined);
            work.record(true);
          }}
          onClose={() => setLayer(undefined)}
        >
          {`${name}’s pair comes off the bench.`}
        </ConfirmDialog>
      )}
      {layer === "remove" && onRemove && (
        <ConfirmDialog
          title={`Take ${name} off the bench?`}
          confirm="Take off the bench"
          cancel="Keep pair"
          busy={removing}
          onConfirm={() => {
            setRemoving(true);
            void onRemove().finally(() => {
              setRemoving(false);
              setLayer(undefined);
            });
          }}
          onClose={() => setLayer(undefined)}
        />
      )}
      {layer === "changed" && (
        <HollowConfirmation
          name={name}
          number={profile.person.number}
          booked={booking?.hollow_id ?? work.holes.current}
          actual={work.hollow}
          passes={work.passes}
          busy={busy}
          error={null}
          onConfirm={() => {
            setLayer(undefined);
            work.record(false);
          }}
          onClose={() => setLayer(undefined)}
        />
      )}
    </Task>
  );
}

type Work = ProfileContext["profile"]["history"][number];
const recent = (history: Work[]) =>
  [...history].sort((a, b) => b.created_at - a.created_at);
const dayOf = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(at);
const zoneName = (seconds: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(seconds * 1000)
    .find(({ type }) => type === "timeZoneName")?.value;

/** What the player had last, and the two hollows kept for next time. */
function Holes({
  work,
  context,
  name,
  zone,
}: {
  work: ReturnType<typeof usePairWork>;
  context: ProfileContext;
  name: string;
  zone: string;
}) {
  const [open, setOpen] = useState(!work.known);
  const { holes, own, locked } = work;
  const last = recent(context.profile.history).slice(0, 3);
  const dirty =
    holes.current !== own.current || holes.preferred !== own.preferred;
  return (
    <section className="grind-one__group" data-tour="grind-preferred">
      <header>
        <h3>{`${name}’s hollows`}</h3>
        <Button
          aria-expanded={open}
          aria-label={`Change ${name}’s hollows`}
          onClick={() => setOpen(!open)}
        >
          Change
        </Button>
      </header>
      {last.length > 0 && (
        <ol className="grind-one__trio">
          {last.map((item) => (
            <li key={item.id}>
              <small>{dayOf(item.created_at, zone)}</small>
              <b>{inches(item.hollow_id)}</b>
            </li>
          ))}
        </ol>
      )}
      {open && (
        <div className="grind-one__holes">
          <HollowSelect
            label="Preferred"
            catalog={context.hollows}
            value={holes.preferred}
            empty="Choose"
            required
            disabled={locked}
            onChange={(preferred) => work.editHoles({ preferred })}
          />
          <HollowSelect
            label="Current"
            catalog={context.hollows}
            value={holes.current}
            empty="Choose"
            required
            disabled={locked}
            onChange={(current) => work.editHoles({ current })}
          />
          {dirty && (
            <Button
              wide
              disabled={locked || !work.known}
              onClick={work.saveHollows}
            >
              Save hollows
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
