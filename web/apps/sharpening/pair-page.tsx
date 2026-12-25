import { Temporal } from "@js-temporal/polyfill";
import { useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  CircleAlert,
  Clock3,
  ExternalLink,
  History,
  Shirt,
  UserCheck,
  UserMinus,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";
import { type Ref, useState } from "react";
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
import { Slab } from "../../../packages/ui/src/slab";
import { passes as passesWord, WALK_IN } from "../../../src/copy";
import { awayZone, clock } from "../../../src/core/game-clock";
import { clubCrest } from "../../brand";
import type { EventRoster, ProfileContext } from "../../client";
import { Ring as Drawn } from "../../hollows/ring";
import { HollowConfirmation } from "../../sharpening";
import { type Leaving, Task } from "../../shell/side";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Alert } from "./alert";
import { inches } from "./bench/art";
import { useNeedsSignal } from "./bench/context";
import { Jot } from "./bench/jot";
import { Way } from "./bench/sessions";
import { dayOf, Holes, recent } from "./holes";
import type { Attempt, PairSet } from "./jobs";
import {
  HollowTiles,
  MainButton,
  NoteField,
  PassStep,
  Said,
} from "./pair-parts";
import { type Trouble, usePairWork, type WorkRead } from "./pair-work";
import { SelectedTours, WorkTours } from "./work-tours";

export type PairOutcome = "sharpened" | "skipped" | "corrected";
export type Ways = {
  onClose: () => void;
  onDone: (
    outcome: PairOutcome,
    said: string,
    name: string,
    completedAt?: number,
    /** What was cut: the hollow and the passes. */
    cut?: string,
  ) => void;
  /** Back to the camera. */
  onNext?: () => void;
  /** Takes a waiting Walk-in off the list. */
  onRemove?: () => Promise<unknown>;
  /** Front Office's volume: the outcome is chosen first, then Complete. */
  quiet?: boolean;
};

export const saidOf = (outcome: "sharpened" | "skipped") =>
  outcome === "skipped" ? "not sharpened" : "sharpened";

/** A pair to be sharpened: its hollow, its passes, and what else can be done with it. */
export function PairPage({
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
  tries,
  keep,
  held,
  leaving,
  onClose,
  onDone,
  onRemove,
  quiet,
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
  draft: PairSet;
  tries?: Map<string, Attempt>;
  keep: (draft: PairSet) => void;
  /** What is set stays on the bench when this closes. */
  held: boolean;
  /** Filled with the way out for another pair that would take this one's place. */
  leaving?: Ref<Leaving>;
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
    tries,
    keep,
    onDone: (outcome, at) =>
      onDone(
        outcome,
        saidOf(outcome),
        name,
        at,
        outcome === "sharpened"
          ? `${inches(work.hollow)}, ${passesWord(work.passes)}`
          : undefined,
      ),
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
  const { number } = profile.person;
  const time = (seconds: number) =>
    clock(seconds, zone) +
    (awayZone(seconds, zone, Temporal.Now.timeZoneId())
      ? ` ${awayZone(seconds, zone, Temporal.Now.timeZoneId())}`
      : "");
  const asked = !work.edited && known && !trouble;
  const [outcome, setOutcome] = useState<"sharpened" | "skipped">("sharpened");
  const skipping = outcome === "skipped";
  /* In Front Office what changed under the hand is said over the pane, beside
     the one thing that takes it up; the button waits below. */
  const stale =
    quiet &&
    trouble?.fix &&
    trouble.fix !== "sign-in" &&
    trouble.said !== "Not saved."
      ? trouble.fix
      : undefined;
  const finish = () =>
    skipping
      ? work.record(true)
      : work.changed
        ? setLayer("changed")
        : work.record(false);
  return (
    <Task
      title={name}
      className={`grind-pair${quiet ? " grind-pair--quiet" : ""}${behind && asked ? " grind-pair--behind" : ""}${trouble && !stale ? " grind-pair--said" : ""}`}
      fact={<WorkTours />}
      busy={busy}
      unsaved={
        !held &&
        !work.saved &&
        (skipping ||
          work.moved ||
          (draft.note !== undefined && draft.note !== note))
      }
      links={quiet}
      leaving={leaving}
      onClose={onClose}
      footer={
        <>
          {trouble && !stale && <Said>{trouble.said}</Said>}
          <MainButton
            trouble={stale ? undefined : trouble}
            busy={busy}
            blocked={noSignal}
            onBack={onClose}
            label={quiet ? "Complete" : "Sharpened"}
            wide
            tour="grind-complete"
            disabled={
              !!stale ||
              locked ||
              (!skipping && (!work.valid || !ready || !work.hollow))
            }
            onPress={finish}
          />
        </>
      }
    >
      {stale && trouble && (
        <Alert className="grind-pair__stale">
          <CircleAlert aria-hidden />
          <strong>{trouble.said}</strong>
          <Button onClick={stale.run}>
            {trouble.said === "This reservation changed"
              ? "Use latest"
              : stale.label}
          </Button>
        </Alert>
      )}
      <SelectedTours
        player={player}
        event={event?.id}
        slot={booking?.slot}
        completed={booking?.completed_at}
        booked={!!booking}
        ready={ready}
        changed={work.least > 1}
        blocked={!!trouble}
        canSave={!locked}
      />
      <div className="grind-pair__facts" data-tour="grind-identity">
        <Facts
          items={[
            { icon: Shirt, text: number && `#${number}` },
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
      {quiet && booking && (
        <Slab
          label="Outcome"
          options={[
            { value: "sharpened", label: "Sharpened" },
            { value: "skipped", label: "Not sharpened" },
          ]}
          value={outcome}
          onChange={setOutcome}
        />
      )}
      <section
        className="grind-pair__group"
        data-tour="grind-requested"
        hidden={skipping}
      >
        {quiet && <h3>Hollow</h3>}
        <HollowTiles
          catalog={hollows}
          rings={context.equipment?.rings}
          work={work}
        />
      </section>
      <section
        className="grind-pair__group grind-pair__group--passes"
        hidden={skipping}
      >
        <PassStep work={work} />
      </section>
      <Holes work={work} context={context} name={name} zone={zone} />
      {event && (
        <section className="grind-pair__group">
          <NoteField work={work} note={note} />
        </section>
      )}
      <Actions className="grind-pair__acts">
        <Action
          sign={<History aria-hidden />}
          disabled={!profile.history.length}
          aria-haspopup="dialog"
          onClick={() => setLayer("history")}
        >
          History
        </Action>
        <Way
          to="/people"
          search={scopedSearch(search, guild, { player })}
          sign={ExternalLink}
        >
          {quiet ? profile.person.name : "Front Office"}
        </Way>
        {booking && !quiet && (
          <Action
            sign={<X aria-hidden />}
            data-tour="grind-outcome"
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
        <Task title={`${name}’s hollows`} onClose={() => setLayer(undefined)}>
          <RowList label={`${name}’s hollows`} cells={{ lead: true }}>
            {recent(profile.history).map((item) => (
              <ListRow
                key={item.id}
                item={item.id}
                lead={<CalendarClock aria-hidden />}
                name={dayOf(item.created_at, zone)}
                meta={
                  item.passes_per_blade
                    ? passesWord(item.passes_per_blade)
                    : undefined
                }
                fact={
                  <>
                    <Drawn id={item.hollow_id} small /> {inches(item.hollow_id)}
                  </>
                }
              />
            ))}
          </RowList>
        </Task>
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
          quiet={quiet}
          name={name}
          number={number}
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
