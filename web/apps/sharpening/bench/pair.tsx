import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  ChevronDown,
  CircleDot,
  CircleSlash,
  Disc3,
  Ellipsis,
  MessageSquare,
  Minus,
  Plus,
  ScanLine,
  UserPlus,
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
  Button,
  Clock,
  ConfirmDialog,
  IconButton,
  Menu,
  MenuItem,
  MenuLink,
  Plate,
  Poster,
  toast,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { feel } from "../../../../packages/ui/src/feel";
import { prefersReducedMotion } from "../../../../packages/ui/src/motion";
import {
  cycles,
  HOLLOW_CHANGE_NEEDS,
  NOT_ON_OFFER,
  PASSES,
  PASSES_PER_BLADE,
  SESSION_POSTS,
  WALK_IN,
} from "../../../../src/copy";
import { officeAccess } from "../../../../src/core/office";
import { reservationArrival } from "../../../../src/session-state";
import { DEFAULT_SETTINGS } from "../../../../src/settings";
import { ringCycles } from "../../../../src/sharpening/work";
import {
  ApiError,
  appHref,
  type EventRoster,
  embedded,
  type Hollow,
  type ProfileContext,
  workspaceKey,
} from "../../../client";
import { grindPaths, routePaths } from "../../../routes";
import { HollowConfirmation, WorkStyles } from "../../../sharpening";
import { Task } from "../../../shell/side";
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
  type Outcome,
  pairJob,
  passRule,
  recordInput,
  takeBack,
  type Waiting,
} from "../jobs";
import { useWorkProfile } from "../player-query";
import { shelf } from "../stock";
import { Blade, inches, isFire } from "./art";
import { clockParts, useBenchState, useNeedsSignal } from "./context";
import { Jot } from "./jot";
import { Ring } from "./ring";
import { ShortRing, shortRing } from "./short-ring";
import { Fault } from "./state";

const changes = (pair: Waiting) => Boolean(pair.hollow_change);

/** The note sent with this pair, then the one left the last time. */
const notes = (pair: Waiting) =>
  [...new Set([pair.note, pair.last_note])].filter(Boolean) as string[];

/** Past this a name can reach over the time that stands under it on a phone. */
const LONG_NAME = 12;

export function pairLook(event: EventRoster, pair: Waiting) {
  const sign = <Plate number={pair.number} letter={pair.letter} />;
  const at =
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
          data-tour="grind-skater"
          data-long={pair.name.length > LONG_NAME ? "" : undefined}
        >
          {face ? <Clock time={face.time} suffix={face.suffix} /> : WALK_IN}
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
  const scope = useWorkspace();
  const { guild } = scope;
  const navigate = useNavigate();
  const player = pair.user_id;
  const work = useWorkProfile(guild, player, event, pair.booked);
  const context = work.authorized ? work.profile.data : undefined;
  const csrf = work.profile.data?.csrf ?? "";
  // Sent at once even without a signal: a write held back would record later, unasked.
  const write = useWrite(guild, csrf, true, "always");
  const [seen, setSeen] = useState<Snapshot>();
  const [layer, setLayer] = useState<
    "hollow" | "leave" | "remove" | "changed"
  >();
  const [saved, setSaved] = useState(false);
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
  const left = ring && ring.remaining - ringCycles(passes || 0);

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
  // The ring cannot take the pair: the other ways off the bench stay open.
  const short =
    !unconfirmed &&
    !denied &&
    !stale &&
    write.isError &&
    shortRing(write.error);
  const trouble: Trouble | undefined = unconfirmed
    ? { said: "Not saved" }
    : denied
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
      : context && pair.booked && !booking
        ? { said: "This reservation is no longer available" }
        : short
          ? { said: write.error?.message ?? "" }
          : stale || work.changed || (context && !work.confirmed)
            ? {
                said: "This reservation changed",
                fix: again("Try again", reread),
              }
            : ringChanged
              ? {
                  said: "Ring changed",
                  fix: again("Use current ring", () => {
                    write.reset();
                    setSeen(fresh);
                  }),
                }
              : hollowsChanged
                ? {
                    said: "Hollows changed",
                    fix: again("Use latest", () => {
                      write.reset();
                      setSeen(fresh);
                    }),
                  }
                : work.profile.error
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
  const gone = !!context && pair.booked && !booking;
  const locked =
    write.isPending || saved || (!!trouble && !short) || !!bench.fault;
  // The ring was replaced from the strip: the pair can be recorded again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the ring moves
  useEffect(() => {
    if (!short || !ringChanged || left === undefined || left < 0) return;
    write.reset();
    setSeen(fresh);
  }, [short, ringChanged, left]);

  // A second press can come before the first has locked the buttons.
  const sending = useRef(false);
  async function send(attempt: Attempt) {
    if (sending.current) return;
    sending.current = true;
    bench.attempts.set(player, attempt);
    try {
      const result = (await write.mutateAsync(attempt.input)) as {
        completedAt?: number;
      };
      setSaved(true);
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
                      // Undone before the bench moved on, this pair is still here.
                      .then(() => setSaved(false)),
                  {
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  },
                  (error, again) =>
                    pair.booked && UNDO_CLOSED.test(error.message)
                      ? bench.correct(player)
                      : toast(error.message, "error", {
                          scope: `pair-${player}`,
                          action: again && { label: "Try again", run: again },
                        }),
                )
            : undefined,
      });
    } catch (error) {
      if (lostAnswer(error)) attempt.failed = true;
      else {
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
    if (saved && body.current && !prefersReducedMotion())
      body.current.dataset.flash = "";
  }, [saved]);

  const step = (by: number) => {
    const next = Math.min(
      MOST_PASSES,
      Math.max(least, (Number.isFinite(passes) ? passes : least) + by),
    );
    feel("tick");
    if (short) write.reset();
    keep({ ...draft, passes: String(next) });
  };
  const choose = (id: string) => {
    feel("tick");
    if (short) write.reset();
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
  return (
    <div className="grind-bench__pair" data-tour-pane="" ref={body}>
      <div
        className="grind-bench__hollow"
        data-changed={was ? "" : undefined}
        data-long={inches(hollow).length > 5 ? "" : undefined}
        data-tour="grind-requested"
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
        <figure data-tour="grind-up-next">
          <Ring id={hollow} figures />
          <figcaption>
            {isFire(hollow) && "FIRE, "}
            {was ? "Changed" : isFire(hollow) ? "no change" : "No change"}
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
      <Blade hollow={hollow}>
        {!trouble && bench.fault}
        {short ? (
          <ShortRing hollow={hollow} />
        ) : (
          trouble && <Fault {...trouble} />
        )}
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
                  onFocus={({ target }) => target.select()}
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
                <span aria-hidden="true">{passes === 1 ? "pass" : PASSES}</span>
              </label>
              <IconButton
                label="One pass more"
                disabled={locked || passes >= MOST_PASSES}
                onClick={() => step(1)}
              >
                <Plus aria-hidden />
              </IconButton>
            </div>
            <p className="grind-bench__left" data-tour="grind-usage">
              {left === undefined
                ? "\u00a0"
                : left >= 0
                  ? `${cycles(left)} left after`
                  : `${cycles(-left)} past its life`}
            </p>
            {isChange && (
              <p className="grind-bench__left">
                {passes <= least ? HOLLOW_CHANGE_NEEDS : "\u00a0"}
              </p>
            )}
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
                  locked ||
                  short ||
                  !context ||
                  !valid ||
                  !bench.canWork ||
                  undefined
                }
                onClick={() => {
                  if (locked || short || !context || !valid || !bench.canWork)
                    return;
                  if (changed) setLayer("changed");
                  else finish(false);
                }}
              >
                {draft.hollow && draft.hollow !== pair.hollow_id
                  ? `Sharpened at ${inches(hollow)}`
                  : "Sharpened"}
              </Button>
            )}
          </div>
          {rings.length > 0 && (
            <Picks
              className="grind-bench__picks"
              fold={false}
              catalog={rings}
              rings={context?.equipment?.rings}
              booked={pair.hollow_id}
              value={hollow}
              disabled={locked}
              onPick={choose}
            />
          )}
          <Glove>
            <Action
              data-tour="grind-actual"
              sign={<Disc3 aria-hidden />}
              disabled={locked || !rings.length}
              aria-haspopup="dialog"
              onClick={() => setLayer("hollow")}
            >
              Hollow
            </Action>
            <Action sign={<UserPlus aria-hidden />} onClick={bench.add}>
              {WALK_IN}
            </Action>
            <Action
              sign={<CircleDot aria-hidden />}
              onClick={() =>
                void navigate({
                  to: grindPaths.hollows,
                  search: scopedSearch({}, guild),
                })
              }
            >
              Rings
            </Action>
            {pair.booked && (
              <Action
                sign={<CircleSlash aria-hidden />}
                disabled={locked || !context || !!noSignal}
                aria-haspopup="dialog"
                onClick={() => setLayer("leave")}
              >
                Not sharpened
              </Action>
            )}
            <Menu
              label="More"
              side="top"
              trigger={
                <Action
                  data-tour="grind-more"
                  sign={<Ellipsis aria-hidden />}
                  disabled={gone}
                >
                  <span data-tour="grind-menu-scan">More</span>
                </Action>
              }
            >
              <MenuItem onClick={() => bench.details(player)}>
                {`${pair.name}’s pair`}
              </MenuItem>
              <MenuItem
                disabled={locked || !csrf || !!noSignal}
                onClick={() => setLayer("remove")}
              >
                Take off the bench
              </MenuItem>
              <MenuItem
                disabled={!bench.canWork || !!bench.fault}
                onClick={bench.onScan}
              >
                Scan
              </MenuItem>
              <MenuItem onClick={bench.onFind}>Find player</MenuItem>
              <MenuItem onClick={bench.onSwitch}>Switch session</MenuItem>
              <MenuItem onClick={bench.onCode}>Enter code</MenuItem>
              <MenuItem onClick={bench.onImage}>Scan image</MenuItem>
              {!embedded && officeAccess(scope).sharpening && (
                <MenuLink
                  href={appHref(
                    `/settings/sharpening?${new URLSearchParams({ guild, part: "posts" })}`,
                  )}
                >
                  {SESSION_POSTS}
                </MenuLink>
              )}
            </Menu>
          </Glove>
        </div>
      </Blade>
      {layer === "hollow" && (
        <Task title="Hollow" onClose={() => setLayer(undefined)}>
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
      {layer === "changed" && (
        <HollowConfirmation
          name={pair.name}
          number={pair.number}
          booked={booking?.hollow_id}
          actual={hollow}
          passes={passes}
          busy={write.isPending}
          error={null}
          onConfirm={() => finish(false)}
          onClose={() => setLayer(undefined)}
        />
      )}
      {layer === "leave" && (
        <ConfirmDialog
          title="Not sharpened?"
          confirm="Not sharpened"
          cancel="Keep pair"
          busy={write.isPending}
          onConfirm={() => finish(true)}
          onClose={() => setLayer(undefined)}
        >
          {`${pair.name}’s pair comes off the bench.`}
        </ConfirmDialog>
      )}
      {layer === "remove" && (
        <ConfirmDialog
          title={`Take ${pair.name} off the bench?`}
          confirm="Take off the bench"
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
          {pair.booked && "This cancels the reservation."}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The quiet actions, large enough for a glove. */
export const Glove = ({ children }: { children: ReactNode }) => (
  <Actions className="grind-bench__glove">{children}</Actions>
);

/**
 * The one ring picker: the rings this server owns, and the rest of the catalog
 * behind a fold. A hollow that was asked for and is not owned stands with them,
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
  fold = true,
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
  fold?: boolean;
  tour?: string;
  legend?: string;
}): ReactElement {
  const { owned, rest } = shelf(catalog, rings);
  const extra = rest.filter(({ id }) => id === booked || id === value);
  const others = rest.filter((item) => !extra.includes(item));
  const tile = (item: Hollow) => (
    <button
      key={item.id}
      type="button"
      aria-pressed={item.id === value}
      data-hollow={item.id}
      data-tour={item.id === value ? tour : undefined}
      onClick={() => onPick(item.id)}
    >
      <Ring id={item.id} />
      {inches(item.id)}
      {rest.includes(item) && <small>{NOT_ON_OFFER}</small>}
    </button>
  );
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
      {fold && others.length > 0 && (
        <details className="grind-pair__other">
          <summary className={buttonClass({ wide: true })}>
            Other hollows
            <ChevronDown aria-hidden />
          </summary>
          <fieldset
            className={`grind-bench__tiles ${className}`}
            disabled={disabled}
          >
            <legend className="sr-only">Other hollows</legend>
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
