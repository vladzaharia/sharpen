import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  ChevronDown,
  CircleSlash,
  Disc3,
  DoorOpen,
  Ellipsis,
  MessageSquare,
  Minus,
  Plus,
  ScanLine,
} from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  Badge,
  Button,
  Clock,
  ConfirmDialog,
  IconButton,
  Menu,
  MenuItem,
  Plate,
  Poster,
  toast,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { feel } from "../../../../packages/ui/src/feel";
import { prefersReducedMotion } from "../../../../packages/ui/src/motion";
import { refusalWords } from "../../../../packages/ui/src/states";
import { media } from "../../../../packages/ui/src/tokens";
import {
  cycles,
  HOLLOW_CHANGE_NEEDS,
  NOT_ON_OFFER,
  PASSES_PER_BLADE,
  WALK_IN,
} from "../../../../src/copy";
import { clock } from "../../../../src/core/game-clock";
import { reservationArrival } from "../../../../src/session-state";
import { DEFAULT_SETTINGS } from "../../../../src/settings";
import { ringCycles } from "../../../../src/sharpening/work";
import {
  ApiError,
  dashboardQuery,
  type EventRoster,
  type Hollow,
  type ProfileContext,
  workspaceKey,
} from "../../../client";
import { routePaths } from "../../../routes";
import { WorkStyles } from "../../../sharpening";
import { Task } from "../../../shell/side";
import { useMedia } from "../../../shell/standing";
import { useWrite } from "../../../use-write";
import { scopedSearch, signInUrl, useWorkspace } from "../../../workspace";
import { recent, Trio } from "../holes";
import {
  type Attempt,
  attemptOf,
  type Draft,
  draftFor,
  leftPasses,
  lostAnswer,
  MOST_PASSES,
  movedUnder,
  type Outcome,
  pairJob,
  passRule,
  recordInput,
  runsShort,
  takeBack,
  type Waiting,
} from "../jobs";
import { useWorkProfile } from "../player-query";
import { life, shelf } from "../stock";
import { Blade, inches, isFire, sharpenedAt } from "./art";
import { clockParts, useBenchState, useNeedsSignal } from "./context";
import { Evening } from "./evening";
import { Jot } from "./jot";
import { Ring } from "./ring";
import { ShortRing } from "./short-ring";
import { Fault } from "./state";

const changes = (pair: Waiting) => Boolean(pair.hollow_change);

/** The note sent with this pair, then the one left the last time. */
const notes = (pair: Waiting) =>
  [...new Set([pair.note, pair.last_note])].filter(Boolean) as string[];

/** Past this a name can reach over the time that stands under it on a phone. */
const LONG_NAME = 12;
/** Past this it takes two lines of smaller letters there. */
const LONGER_NAME = 18;

export function pairLook(event: EventRoster, pair: Waiting) {
  const sign = (
    <Plate number={pair.number} name={pair.name} letter={pair.letter} />
  );
  // The time of the slot, as everywhere; when the player comes is said in words.
  const at = pair.booked && event.startsAt + pair.slot * event.slotMinutes * 60;
  const arrival =
    pair.booked && reservationArrival(event.startsAt, pair, event.slotMinutes);
  const face = at ? clockParts(at, event.timeZone) : undefined;
  return {
    shut: {
      sign,
      name: pair.name,
      fact: (
        <>
          {notes(pair).length > 0 && (
            <MessageSquare
              className="grind-bench__mark"
              role="img"
              aria-label="Note"
            />
          )}
          {changes(pair) && (
            <ArrowLeftRight
              className="grind-bench__mark"
              role="img"
              aria-label="Hollow change"
            />
          )}
          {inches(pair.hollow_id)}
          <small>
            {face ? `${face.time} ${face.suffix ?? ""}`.trim() : WALK_IN}
          </small>
        </>
      ),
    },
    opened: {
      sign,
      name: pair.name,
      fact: (
        <span
          data-long={
            pair.name.length > LONGER_NAME
              ? "two"
              : pair.name.length > LONG_NAME
                ? "one"
                : undefined
          }
        >
          {face ? <Clock time={face.time} suffix={face.suffix} /> : WALK_IN}
          {arrival && arrival !== at && (
            <small>{`Arrives ${clock(arrival, event.timeZone)}`}</small>
          )}
        </span>
      ),
    },
  };
}

type Snapshot = {
  epoch?: number;
  id?: string;
  rings: Record<string, number>;
  current: string | null;
  preferred: string | null;
};
const snapshotOf = ({ equipment, profile }: ProfileContext): Snapshot => ({
  epoch: equipment?.epoch,
  id: equipment?.id,
  rings: Object.fromEntries(
    (equipment?.rings ?? []).map(({ id, generation }) => [id, generation]),
  ),
  current: profile.current_hollow,
  preferred: profile.preferred_hollow,
});

/** Past this an outcome is corrected, not taken back. */
export const UNDO_CLOSED = /Undo is closed/u;

type Trouble = { said: string; fix?: ReactNode };

export function PairBody({
  event,
  pair,
}: {
  event: EventRoster;
  pair: Waiting;
}) {
  const bench = useBenchState();
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const player = pair.user_id;
  const work = useWorkProfile(guild, player, event, pair.booked);
  const csrf = work.profile.data?.csrf ?? "";
  // Sent at once even without a signal: a write held back would record later, unasked.
  const write = useWrite(guild, csrf, true, "always");
  const [saved, setSaved] = useState<Attempt["tone"]>();
  const sent = write.isPending || !!saved;
  // From the press on the pair stands as it was recorded: what is read of it now is its next one.
  const [pressed, setPressed] = useState<ProfileContext>();
  const context =
    (sent && pressed) || (work.authorized ? work.profile.data : undefined);
  const [seen, setSeen] = useState<Snapshot>();
  const [layer, setLayer] = useState<"hollow" | "leave" | "more" | "remove">();
  const [opened] = useState(() => {
    const found = draftFor(bench.drafts.get(player), pair.hollow_id);
    // A stale draft stays until Try again, so coming back still says it changed.
    if (!found.changed) bench.drafts.set(player, found.draft);
    return found;
  });
  const [draft, setDraft] = useState(opened.draft);
  const [stale, setStale] = useState(opened.changed);
  const keep = (next: Omit<Draft, "booked">) => {
    const kept = { ...next, booked: pair.hollow_id };
    bench.drafts.set(player, kept);
    setDraft(kept);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page of the pair changed it
  useEffect(() => {
    setDraft((now) => bench.drafts.get(player) ?? now);
  }, [bench.edition]);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const queryClient = useQueryClient();
  const body = useRef<HTMLDivElement>(null);
  const noSignal = useNeedsSignal("Recording a pair needs a signal");
  if (context && !seen) setSeen(snapshotOf(context));

  const booking = work.booking;
  const hollow = draft.hollow ?? pair.hollow_id;
  const current = context?.profile.current_hollow;
  const {
    changed,
    warns,
    least: minimum,
    start,
  } = passRule({
    hollow,
    booked: pair.booked ? pair.hollow_id : undefined,
    hollowChange: changes(pair),
    current,
    usual:
      context?.equipment?.cyclesPerBlade ?? DEFAULT_SETTINGS.cyclesPerBlade,
  });
  // Once the player's own hollows are read they say whether a Walk-in's is a change.
  const isChange = !pair.booked && !context ? changes(pair) : warns;
  const least = isChange ? Math.max(minimum, 10) : minimum;
  const passes = Number(draft.passes ?? Math.max(start, least));
  const valid =
    Number.isInteger(passes) && passes >= least && passes <= MOST_PASSES;
  const ring = context?.equipment?.rings?.find(({ id }) => id === hollow);
  const needed = ringCycles(passes || 0);
  const left = ring && ring.remaining - needed;
  const short = runsShort(ring, needed);

  const fresh = context && snapshotOf(context);
  const ringChanged =
    seen &&
    fresh &&
    (seen.epoch !== fresh.epoch ||
      seen.id !== fresh.id ||
      seen.rings[hollow] !== fresh.rings[hollow]);
  const hollowsChanged =
    seen &&
    fresh &&
    (seen.current !== fresh.current || seen.preferred !== fresh.preferred);
  // What failed here, on the pair page or at the scanner is tried again from here.
  const held = !!bench.attempts.get(player)?.failed;
  const unconfirmed =
    (write.isError && lostAnswer(write.error)) || (held && write.isIdle);
  // The bench dropped the attempt: the pair showed as recorded in the meantime.
  const over = unconfirmed && !bench.attempts.has(player);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the attempt is dropped
  useEffect(() => {
    if (!over) return;
    write.reset();
  }, [over]);
  const denied =
    (work.profile.data && !work.authorized) ||
    (work.profile.error instanceof ApiError &&
      [401, 403].includes(work.profile.error.status));
  const known = Boolean(
    context?.profile.preferred_hollow && context.profile.current_hollow,
  );
  const again = (label: string, act: () => void) => (
    <Button onClick={act}>{label}</Button>
  );
  const reread = () => {
    write.reset();
    if (stale) {
      keep({ note: bench.drafts.get(player)?.note });
      setStale(false);
    }
    void queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
    void work.profile.refetch();
  };
  const gone = !sent && !!context && pair.booked && !booking;
  const moved = movedUnder({
    sent,
    gone,
    reservation: stale || !!work.changed || (!!context && !work.confirmed),
    ring: ringChanged,
    hollows: hollowsChanged,
  });
  const trouble: Trouble | undefined = unconfirmed
    ? {
        said: refusalWords(write.error ?? bench.attempts.get(player)?.error),
      }
    : denied && !sent
      ? {
          said: "Sharpening access required",
          fix: (
            <a
              className="button"
              href={signInUrl(location.pathname + location.search)}
            >
              Sign in
            </a>
          ),
        }
      : moved === "gone"
        ? { said: "This reservation is no longer available" }
        : moved === "reservation"
          ? {
              said: "This reservation changed",
              fix: again("Try again", reread),
            }
          : moved === "ring"
            ? {
                said: "Ring changed",
                fix: again("Use current ring", () => {
                  write.reset();
                  setSeen(fresh);
                }),
              }
            : moved === "hollows"
              ? {
                  said: "Hollows changed",
                  fix: again("Use latest", () => {
                    write.reset();
                    setSeen(fresh);
                  }),
                }
              : work.profile.error && !sent
                ? {
                    said: "Couldn’t load this pair",
                    fix: again("Try again", reread),
                  }
                : write.error
                  ? {
                      said: write.error.message,
                      fix: again("Try again", reread),
                    }
                  : undefined;
  const locked = sent || !!trouble || !!bench.fault;
  // A ring that was short and has been replaced is the one to record on.
  const wasShort = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the ring moves
  useEffect(() => {
    if (!ringChanged) wasShort.current = short;
    else if (wasShort.current && !short) setSeen(fresh);
  }, [short, ringChanged]);

  // A second press can come before the first has locked the buttons.
  const sending = useRef(false);
  async function send(attempt: Attempt) {
    if (sending.current) return;
    sending.current = true;
    bench.attempts.set(player, attempt);
    setPressed(context);
    try {
      const result = (await write.mutateAsync(attempt.input)) as {
        completedAt?: number;
      };
      setSaved(attempt.tone);
      setLayer(undefined);
      bench.attempts.delete(player);
      bench.drafts.delete(player);
      feel("success");
      const completedAt = result.completedAt;
      toast(attempt.said, attempt.tone, {
        scope: `pair-${player}`,
        undo:
          attempt.undoable && completedAt
            ? () =>
                takeBack(
                  // Not `mutate`: its callbacks are dropped with the pair's pane.
                  (body) =>
                    undo
                      .mutateAsync(body)
                      // Undone before the bench moved on, this pair is still here,
                      // and is worked on again once it is read as undone.
                      .then(() =>
                        queryClient.refetchQueries(
                          { queryKey: workspaceKey(guild), type: "active" },
                          { cancelRefetch: false },
                        ),
                      )
                      .then(() => setSaved(undefined)),
                  {
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  },
                  (error, again) =>
                    pair.booked && UNDO_CLOSED.test(error.message)
                      ? bench.correct(player)
                      : toast(refusalWords(error), "error", {
                          scope: `pair-${player}`,
                          action: again && { label: "Try again", run: again },
                        }),
                )
            : undefined,
      });
    } catch (error) {
      if (lostAnswer(error)) {
        attempt.failed = true;
        attempt.error = error;
      } else {
        bench.attempts.delete(player);
        // A refusal often means the ring or the hollows moved on: read which.
        void work.profile.refetch();
      }
      setLayer(undefined);
      feel("failure");
      if (!here.current)
        toast(`${pair.name}, not saved`, "error", {
          scope: `pair-${player}`,
          action: {
            label: "Open",
            run: () =>
              void navigate({
                to: routePaths.scan,
                search: (current) =>
                  scopedSearch(current, guild, {
                    event: event.id,
                    open: pairJob(player),
                  }),
              }),
          },
        });
    } finally {
      sending.current = false;
    }
  }
  const attempt = (outcome: Outcome, input: object) =>
    void send(attemptOf(bench.attempts.get(player), outcome, pair.name, input));
  const undo = useWrite(guild, csrf, true, "always");
  const finish = (skipped: boolean) => {
    if (!context) return;
    const { profile, equipment } = context;
    attempt(
      skipped ? "skipped" : "sharpened",
      recordInput({
        player,
        booking,
        eventId: event.id,
        skipped,
        correct: false,
        hollow,
        passes,
        changed,
        equipment,
        holes: {
          current: profile.current_hollow ?? "",
          preferred: profile.preferred_hollow ?? "",
        },
        profile,
        note: draft.note,
      }),
    );
  };
  useEffect(() => {
    if (saved === "success" && body.current && !prefersReducedMotion())
      body.current.dataset.flash = "";
  }, [saved]);

  const step = (by: number) => {
    const next = Math.min(
      MOST_PASSES,
      Math.max(least, (Number.isFinite(passes) ? passes : least) + by),
    );
    feel("tick");
    keep({ ...draft, passes: String(next) });
  };
  const choose = (id: string) => {
    feel("tick");
    // The number of passes belongs to the hollow it was set for.
    keep({
      note: draft.note,
      hollow: id === pair.hollow_id ? undefined : id,
    });
    setLayer(undefined);
  };
  const was =
    draft.hollow && draft.hollow !== pair.hollow_id
      ? pair.hollow_id
      : isChange && current && current !== hollow
        ? current
        : undefined;
  const first = !pair.booked && !!context && !known;
  const form = context && (
    <Button
      variant="primary"
      size="big"
      wide
      className="grind-bench__done"
      disabled={locked}
      onClick={() => bench.pick(context.profile)}
    >
      Set hollows
    </Button>
  );
  const rings = context?.hollows ?? [];
  const own = useLives(guild)(hollow);
  const phone = !useMedia(media.side);
  // A phone on its side has no room for a fifth tool.
  const low = useMedia("(max-height: 30em)") && !phone;
  const stop = trouble ? <Fault {...trouble} /> : bench.fault;
  const needs = isChange && passes <= least;
  const spent = short && ring && (
    <ShortRing hollow={hollow} left={ring.remaining} needed={needed} />
  );
  const after = (
    <p className="grind-bench__left" data-tour="grind-usage">
      {left === undefined ? "\u00a0" : `${cycles(left)} left after`}
    </p>
  );
  const { tell } = bench;
  const told = short ? hollow : undefined;
  useEffect(() => tell(told), [tell, told]);
  return (
    <div className="grind-bench__pair" data-tour-pane="" ref={body}>
      <div
        className="grind-bench__hollow"
        data-changed={was ? "" : undefined}
        data-long={inches(hollow).length > 4 ? "" : undefined}
        data-tour="grind-requested"
        data-tour-frame=".ui-poster__text, figure"
      >
        <Poster
          as="p"
          lines={[inches(hollow).replace(" FIRE", "")]}
          cap={0.19}
          width={was ? 0.72 : 0.66}
        />
        {shelf(rings, context?.equipment?.rings).rest.some(
          ({ id }) => id === hollow,
        ) && <p className="grind-bench__off">{NOT_ON_OFFER}</p>}
        {was && (
          <p className="grind-bench__was" data-tour="grind-change">
            <span className="sr-only">Was </span>
            <s>{inches(was)}</s>
          </p>
        )}
        <figure>
          <Ring id={hollow} figures left={own && own.left / own.full} />
          <figcaption>
            {isFire(hollow) && "FIRE, "}
            {was
              ? isFire(hollow)
                ? "changed"
                : "Changed"
              : isFire(hollow)
                ? "no change"
                : "No change"}
          </figcaption>
        </figure>
        {!!context?.profile.history.length && (
          <div className="grind-bench__last">
            <h3>{`${pair.name}’s hollows`}</h3>
            <Trio
              last={recent(context.profile.history)}
              zone={event.timeZone}
            />
          </div>
        )}
      </div>
      <Blade hollow={hollow} struck={saved === "success"}>
        {notes(pair).map((note) => (
          <Jot key={note}>{note}</Jot>
        ))}
        <div className="grind-bench__stand">
          <div className="grind-bench__side">
            <div className="grind-bench__passes" data-tour="grind-passes">
              <IconButton
                label="One pass less"
                disabled={locked || passes <= least}
                onClick={() => step(-1)}
              >
                <Minus aria-hidden />
              </IconButton>
              <label>
                <input
                  aria-label={PASSES_PER_BLADE}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={2}
                  value={draft.passes ?? String(passes)}
                  disabled={locked}
                  aria-invalid={!valid || undefined}
                  onClick={({ currentTarget }) => currentTarget.select()}
                  onChange={({ target }) =>
                    keep({ ...draft, passes: target.value.replace(/\D/g, "") })
                  }
                  onBlur={() =>
                    draft.passes !== undefined &&
                    keep({
                      ...draft,
                      passes: leftPasses(draft.passes, least),
                    })
                  }
                />
                <span aria-hidden="true">
                  {passes === 1
                    ? "pass per blade"
                    : PASSES_PER_BLADE.toLowerCase()}
                </span>
              </label>
              <IconButton
                label="One pass more"
                disabled={locked || passes >= MOST_PASSES}
                onClick={() => step(1)}
              >
                <Plus aria-hidden />
              </IconButton>
            </div>
            {/* One place for whatever must be said before the button is
                pressed, so that the button never moves. */}
            <div className="grind-bench__slot" data-tour-keep="">
              {stop || (
                <>
                  {spent || after}
                  {needs && !(phone && spent) && (
                    <p className="grind-bench__left">{HOLLOW_CHANGE_NEEDS}</p>
                  )}
                </>
              )}
            </div>
            {unconfirmed ? (
              <Button
                variant="primary"
                size="big"
                wide
                className="grind-bench__done"
                blocked={noSignal}
                aria-disabled={write.isPending || undefined}
                onClick={() => {
                  if (write.isPending) return;
                  const kept = bench.attempts.get(player);
                  if (kept) void send(kept);
                }}
              >
                Try again
              </Button>
            ) : gone ? (
              <Button
                variant="primary"
                size="big"
                wide
                className="grind-bench__done"
                onClick={reread}
              >
                Back
              </Button>
            ) : first ? (
              form
            ) : (
              <Button
                variant="primary"
                size="big"
                wide
                className="grind-bench__done"
                data-tour="grind-complete"
                blocked={noSignal}
                aria-disabled={
                  locked || !context || !valid || !bench.canWork || undefined
                }
                onClick={() => {
                  if (locked || !context || !valid || !bench.canWork) return;
                  finish(false);
                }}
              >
                {sharpenedAt(draft.hollow, pair.hollow_id)}
              </Button>
            )}
          </div>
          {rings.length > 0 && (
            <div className="grind-bench__picks">
              <Picks
                tour="grind-actual"
                catalog={rings}
                rings={context?.equipment?.rings}
                booked={pair.hollow_id}
                value={hollow}
                disabled={locked}
                onPick={choose}
              />
            </div>
          )}
          <Glove>
            <Action
              className="grind-bench__scan"
              data-tour="grind-menu-scan"
              sign={<ScanLine aria-hidden />}
              disabled={!bench.canWork || !!bench.fault}
              onClick={bench.onScan}
            >
              Scan
            </Action>
            <Action
              data-tour="grind-actual"
              sign={<Disc3 aria-hidden />}
              disabled={locked || !rings.length}
              aria-haspopup="dialog"
              onClick={() => setLayer("hollow")}
            >
              Change hollow
            </Action>
            <Action sign={<DoorOpen aria-hidden />} onClick={bench.add}>
              <span className="grind-bench__whole">{WALK_IN}</span>
            </Action>
            {pair.booked && !low && (
              <Action
                data-tour="grind-not-sharpened"
                sign={<CircleSlash aria-hidden />}
                disabled={locked || !context || !!noSignal}
                aria-haspopup="dialog"
                onClick={() => setLayer("leave")}
              >
                Not sharpened
              </Action>
            )}
            {phone ? (
              <Action
                data-tour="grind-more"
                sign={<Ellipsis aria-hidden />}
                disabled={gone}
                aria-haspopup="dialog"
                onClick={() => setLayer("more")}
              >
                More
              </Action>
            ) : (
              <Menu
                label="More"
                trigger={
                  <Action
                    data-tour="grind-more"
                    sign={<Ellipsis aria-hidden />}
                    disabled={gone}
                  >
                    More
                  </Action>
                }
              >
                <MenuItem onClick={() => bench.details(player)}>
                  {`${pair.name}’s pair`}
                </MenuItem>
                {pair.booked && low && (
                  <MenuItem
                    disabled={locked || !context || !!noSignal}
                    onClick={() => setLayer("leave")}
                  >
                    Not sharpened
                  </MenuItem>
                )}
                <MenuItem
                  disabled={locked || !csrf || !!noSignal}
                  onClick={() => setLayer("remove")}
                >
                  Take off the bench
                </MenuItem>
              </Menu>
            )}
          </Glove>
        </div>
        {!phone && <Evening event={event} told={told} />}
      </Blade>
      {layer === "more" && (
        <Task title={pair.name} onClose={() => setLayer(undefined)}>
          <div className="grind-bench__more">
            <Button
              wide
              onClick={() => {
                setLayer(undefined);
                bench.details(player);
              }}
            >
              {`${pair.name}’s pair`}
            </Button>
            <Button
              wide
              disabled={locked || !csrf || !!noSignal}
              onClick={() => setLayer("remove")}
            >
              Take off the bench
            </Button>
          </div>
        </Task>
      )}
      {layer === "hollow" && (
        <Task
          title={`${pair.name}’s hollow`}
          onClose={() => setLayer(undefined)}
        >
          <Picks
            catalog={rings}
            rings={context?.equipment?.rings}
            booked={pair.hollow_id}
            value={hollow}
            onPick={choose}
          />
        </Task>
      )}
      {isChange && <WorkStyles />}
      {layer === "leave" && (
        <ConfirmDialog
          title="Not sharpened?"
          confirm="Not sharpened"
          cancel="Keep pair"
          busy={write.isPending}
          onConfirm={() => finish(true)}
          onClose={() => setLayer(undefined)}
        >
          {`${pair.name} gets a message.`}
        </ConfirmDialog>
      )}
      {layer === "remove" && (
        <ConfirmDialog
          title={`Take ${pair.name} off the bench?`}
          confirm="Take off the bench"
          tone="danger"
          cancel="Keep pair"
          busy={write.isPending}
          onConfirm={() =>
            attempt(
              "removed",
              pair.booked
                ? {
                    action: "reservation-cancel",
                    profileId: player,
                    sessionId: event.id,
                    slot: pair.slot,
                  }
                : {
                    action: "walkin-remove",
                    profileId: player,
                    sessionId: event.id,
                  },
            )
          }
          onClose={() => setLayer(undefined)}
        >
          {pair.booked
            ? `Cancels the reservation. ${pair.name} gets a message.`
            : `${pair.name} gets no message.`}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The life of each ring, as the Hollows page counts it. */
function useLives(guild: Parameters<typeof dashboardQuery>[0]) {
  const { data } = useQuery(dashboardQuery(guild));
  return (id: string) => {
    const ring = data?.hollows.find((one) => one.id === id && one.enabled);
    return ring && life(ring, data!.settings);
  };
}

/** The quiet actions, large enough for a glove. */
export const Glove = ({ children }: { children: ReactNode }) => (
  <Actions className="grind-bench__glove">{children}</Actions>
);

/**
 * The one ring picker: the hollows on offer, and the rest of the catalog behind
 * a fold. A hollow that was asked for and is not on offer stands with the first,
 * marked.
 */
export function Picks({
  catalog,
  rings,
  booked,
  value,
  disabled,
  onPick,
  className = "",
  tour,
  legend = "Hollow",
}: {
  catalog: Hollow[];
  rings?: Parameters<typeof shelf>[1];
  booked?: string;
  value: string;
  disabled?: boolean;
  onPick: (id: string) => void;
  className?: string;
  tour?: string;
  legend?: string;
}): ReactElement {
  const { guild } = useWorkspace();
  const lives = useLives(guild);
  const { owned, rest } = shelf(catalog, rings);
  const extra = rest.filter(({ id }) => id === booked || id === value);
  const others = rest.filter((item) => !extra.includes(item));
  const tile = (item: Hollow) => {
    const own = lives(item.id);
    return (
      <button
        key={item.id}
        type="button"
        aria-pressed={item.id === value}
        data-hollow={item.id}
        data-tour={item.id === value ? tour : undefined}
        onClick={() => onPick(item.id)}
      >
        <Ring id={item.id} left={own && own.left / own.full} />
        {inches(item.id)}
        {extra.includes(item) && <small>{NOT_ON_OFFER}</small>}
        {own?.status && (
          <Badge fill={own.status === "empty" ? "danger" : "warning"}>
            {own.status === "empty" ? "Empty" : "Low"}
          </Badge>
        )}
      </button>
    );
  };
  return (
    <>
      <fieldset
        className={`grind-bench__tiles ${className}`}
        disabled={disabled}
      >
        <legend className={legend === "Hollow" ? "sr-only" : undefined}>
          {legend}
        </legend>
        {[...owned, ...extra].map(tile)}
      </fieldset>
      {others.length > 0 && (
        <details className="grind-pair__other">
          <summary className={buttonClass({ wide: true })}>
            {NOT_ON_OFFER}
            <ChevronDown aria-hidden />
          </summary>
          <fieldset
            className={`grind-bench__tiles ${className}`}
            disabled={disabled}
          >
            <legend className="sr-only">{NOT_ON_OFFER}</legend>
            {others.map(tile)}
          </fieldset>
        </details>
      )}
    </>
  );
}

export function ScanAct({ label = "Scan" }: { label?: string }) {
  const { onScan, canWork, fault } = useBenchState();
  return (
    <Action
      sign={<ScanLine aria-hidden />}
      disabled={!canWork || !!fault}
      data-tour="grind-scan"
      onClick={onScan}
    >
      {label}
    </Action>
  );
}
