import { useNavigate } from "@tanstack/react-router";
import {
  CircleDot,
  Disc3,
  Ellipsis,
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
import { feel } from "../../../../packages/ui/src/feel";
import { prefersReducedMotion } from "../../../../packages/ui/src/motion";
import {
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
} from "../../../client";
import { grindPaths } from "../../../routes";
import { Task } from "../../../shell/side";
import { useWrite } from "../../../use-write";
import { scopedSearch, signInUrl, useWorkspace } from "../../../workspace";
import { MOST_PASSES, passRule } from "../jobs";
import { useWorkProfile } from "../player-query";
import { Blade, inches, isFire } from "./art";
import { clockParts, useBenchState, useNeedsSignal } from "./context";
import { Jot } from "./jot";
import { Ring } from "./ring";
import { Fault } from "./state";

export type Waiting =
  | (EventRoster["reservations"][number] & { booked: true })
  | (EventRoster["walkIns"][number] & { booked: false });

export function waitingOf(event: EventRoster, player: string) {
  const booking = event.reservations.find(({ user_id }) => user_id === player);
  if (booking) return { ...booking, booked: true } as Waiting;
  const walkIn = event.walkIns.find(({ user_id }) => user_id === player);
  return walkIn && ({ ...walkIn, booked: false } as Waiting);
}

const changes = (pair: Waiting) => Boolean(pair.hollow_change);

export function pairLook(event: EventRoster, pair: Waiting) {
  const sign = <Plate number={pair.number} />;
  const at =
    pair.booked && reservationArrival(event.startsAt, pair, event.slotMinutes);
  const face = at ? clockParts(at, event.timeZone) : undefined;
  return {
    shut: {
      sign,
      name: pair.name,
      fact: (
        <>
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
        <span data-tour="grind-skater">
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
  const [layer, setLayer] = useState<"hollow" | "leave" | "remove">();
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState(bench.drafts.get(player) ?? {});
  const keep = (next: typeof draft) => {
    bench.drafts.set(player, next);
    setDraft(next);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page of the pair changed it
  useEffect(() => {
    setDraft((now) => bench.drafts.get(player) ?? now);
  }, [bench.edition]);
  const body = useRef<HTMLDivElement>(null);
  const noSignal = useNeedsSignal("Recording a pair needs a signal");
  if (context && !seen) setSeen(snapshotOf(context));

  const booking = work.booking;
  const hollow = draft.hollow ?? pair.hollow_id;
  const current = context?.profile.current_hollow;
  const {
    changed,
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
  // Until the player's own hollows are known, a Walk-in's list says whether it is a change.
  const isChange =
    pair.booked || context ? changed || changes(pair) : changes(pair);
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
  const unconfirmed =
    write.isError &&
    !(write.error instanceof ApiError && write.error.status < 500);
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
    void work.profile.refetch();
  };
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
        : work.changed || (context && !work.confirmed)
          ? { said: "This reservation changed", fix: again("Retry", reread) }
          : ringChanged
            ? {
                said: "Ring changed",
                fix: again("Use current ring", () => setSeen(fresh)),
              }
            : hollowsChanged
              ? {
                  said: "Hollows changed",
                  fix: again("Use latest", () => setSeen(fresh)),
                }
              : work.profile.error
                ? { said: "Not loaded", fix: again("Retry", reread) }
                : write.error
                  ? { said: write.error.message, fix: again("Retry", reread) }
                  : undefined;
  const gone = !!context && pair.booked && !booking;
  const locked = write.isPending || saved || !!trouble || !!bench.fault;

  async function send(input: object, said: string, undoable: boolean) {
    try {
      const result = (await write.mutateAsync(input)) as {
        completedAt?: number;
      };
      setSaved(true);
      setLayer(undefined);
      bench.drafts.delete(player);
      feel("success");
      const completedAt = result.completedAt;
      toast(said, "success", {
        scope: `pair-${player}`,
        undo:
          undoable && completedAt
            ? () =>
                // Not `mutate`: its callbacks are dropped with the pair's pane.
                void undo
                  .mutateAsync({
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  })
                  .catch((error: Error) =>
                    pair.booked && UNDO_CLOSED.test(error.message)
                      ? bench.correct(player)
                      : toast(error.message, "error", {
                          scope: `pair-${player}`,
                        }),
                  )
            : undefined,
      });
    } catch {
      setLayer(undefined);
      feel("failure");
    }
  }
  const undo = useWrite(guild, csrf, true, "always");
  const finish = (skipped: boolean) => {
    if (!context) return;
    const { profile, equipment } = context;
    void send(
      {
        action: booking ? "profile-complete" : "profile-sharpen",
        profileId: player,
        sessionId: booking?.session_id,
        slot: booking?.slot,
        expectedBookedHollow: booking?.hollow_id,
        expectedCompletedAt: booking
          ? (booking.completed_at ?? null)
          : undefined,
        eventId: booking ? undefined : event.id,
        hollow: skipped ? booking?.hollow_id : hollow,
        pairs: skipped ? 0 : undefined,
        correct: false,
        equipmentEpoch: equipment?.epoch,
        ringGeneration: skipped ? undefined : ring?.generation,
        cyclesPerBlade: skipped ? 0 : passes,
        hollowChangeConfirmed: changed,
        confirmProfileHollows: known && !skipped,
        currentHollow: profile.current_hollow ?? "",
        preferredHollow: profile.preferred_hollow ?? "",
        expectedCurrentHollow: profile.current_hollow,
        expectedPreferredHollow: profile.preferred_hollow,
        note: draft.note,
      },
      skipped ? `${pair.name}, not sharpened` : `${pair.name}, sharpened`,
      true,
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
  return (
    <div className="grind-bench__pair" data-tour-pane="" ref={body}>
      <div
        className="grind-bench__hollow"
        data-changed={was ? "" : undefined}
        data-tour="grind-requested"
      >
        <Poster
          as="p"
          lines={[inches(hollow).replace(" FIRE", "")]}
          cap={0.19}
          width={was ? 0.72 : 0.66}
        />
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
      </div>
      <Blade hollow={hollow}>
        {!trouble && bench.fault}
        {trouble && <Fault {...trouble} />}
        {pair.note && <Jot>{pair.note}</Jot>}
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
                    !valid &&
                    keep({
                      ...draft,
                      passes: String(
                        Math.min(MOST_PASSES, Math.max(least, passes || 0)),
                      ),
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
                  ? `${left} cycles left after`
                  : `${-left} cycles past its life`}
            </p>
            {unconfirmed ? (
              <Button
                variant="primary"
                size="big"
                wide
                className="grind-bench__done"
                blocked={noSignal}
                disabled={write.isPending}
                onClick={() =>
                  void send(
                    write.variables as object,
                    `${pair.name}, sharpened`,
                    true,
                  )
                }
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
                disabled={locked || !context || !valid || !bench.canWork}
                onClick={() => finish(false)}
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
              hollows={nearest(rings, pair.hollow_id, hollow)}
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
              {pair.booked && (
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
          <Picks hollows={rings} value={hollow} onPick={choose} />
        </Task>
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
            void send(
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
              `${pair.name} is off the bench`,
              false,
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

/** Five hollows around the booked one, so the tiles keep still when another is picked. */
export function nearest(rings: Hollow[], booked: string, picked: string) {
  const at = rings.findIndex(({ id }) => id === booked);
  const from = Math.max(0, Math.min(at - 2, rings.length - 5));
  const near = rings.slice(from, from + 5);
  const other = rings.find(({ id }) => id === picked);
  return !other || near.includes(other) ? near : [...near.slice(0, 4), other];
}

/** The quiet actions, large enough for a glove. */
export const Glove = ({ children }: { children: ReactNode }) => (
  <Actions className="grind-bench__glove">{children}</Actions>
);

export function Picks({
  hollows,
  value,
  disabled,
  onPick,
  className = "",
}: {
  hollows: Hollow[];
  value: string;
  disabled?: boolean;
  onPick: (id: string) => void;
  className?: string;
}): ReactElement {
  return (
    <fieldset className={`grind-bench__tiles ${className}`} disabled={disabled}>
      <legend className={className ? "" : "sr-only"}>Hollow</legend>
      {hollows.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === value}
          onClick={() => onPick(item.id)}
        >
          <Ring id={item.id} />
          {inches(item.id)}
        </button>
      ))}
    </fieldset>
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
