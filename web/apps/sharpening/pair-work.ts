import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { refusalWords } from "../../../packages/ui/src/states";
import { reservationArrival } from "../../../src/session-state";
import { DEFAULT_SETTINGS } from "../../../src/settings";
import { bookingOutcome, ringCycles } from "../../../src/sharpening/work";
import {
  ApiError,
  type EventRoster,
  type ProfileContext,
  workspaceKey,
} from "../../client";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import {
  type Attempt,
  lostAnswer,
  MOST_PASSES,
  movedUnder,
  type PairSet,
  passRule,
  recordInput,
  requestOf,
  runsShort,
  waitingOf,
  walkedOf,
} from "./jobs";
import type { useWorkProfile } from "./player-query";

/** What is said of a pair that could not be read. One that is not there says so itself. */
export const unreadPair = (error: Error) =>
  error instanceof ApiError && error.status === 404
    ? error
    : "Couldn’t load this pair";

export type WorkRead = ReturnType<typeof useWorkProfile>;
/** What stands in the way, and the one thing that puts it right. */
export type Trouble = {
  said: string;
  fix?: { label: string; run: () => void } | "sign-in";
};

/** What a record is checked against, as it was when the form opened. */
const snapshotOf = ({ equipment, profile }: ProfileContext) => ({
  epoch: equipment?.epoch,
  id: equipment?.id,
  rings: Object.fromEntries(
    (equipment?.rings ?? []).map(({ id, generation }) => [id, generation]),
  ) as Record<string, number>,
  current: profile.current_hollow,
  preferred: profile.preferred_hollow,
});

/** Refusals that no second try can turn round. */
const FINAL =
  /different equipment|could not be verified|session is over|was cancelled/u;

export function usePairWork({
  work,
  context,
  player,
  event,
  correcting = false,
  gone = false,
  stop,
  draft,
  keep,
  tries,
  onDone,
}: {
  work: WorkRead;
  context: ProfileContext;
  player: string;
  event?: EventRoster;
  correcting?: boolean;
  /** The reservation this was opened for is no longer the player’s. */
  gone?: boolean;
  /** What stops every record of the session. */
  stop?: Trouble;
  draft: PairSet;
  keep: (draft: PairSet) => void;
  /** What was last tried on each pair, so the same record again is the same request. */
  tries?: Map<string, Attempt>;
  onDone: (outcome: "sharpened" | "skipped", completedAt?: number) => void;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  // Sent at once even without a signal: a write held back would record later, unasked.
  const write = useWrite(guild, context.csrf, true, "always");
  const [saved, setSaved] = useState(false);
  // Saved hollows change the passes: nothing is recorded until they are read.
  const [rereading, setRereading] = useState(false);
  const [seen, setSeen] = useState(() => snapshotOf(context));
  const { profile, equipment } = context;
  const { name } = profile.person;
  const own = {
    current: profile.current_hollow ?? "",
    preferred: profile.preferred_hollow ?? "",
  };
  const [edited, setEdited] = useState<typeof own>();
  const holes = edited ?? own;
  const known = Boolean(holes.current && holes.preferred);
  const pair = event && waitingOf(event, player);
  const booking = work.booking;
  const walked =
    correcting && !booking && event ? walkedOf(event, player) : undefined;
  const asked = booking?.hollow_id || pair?.hollow_id || holes.preferred;
  const hollow = draft.hollow ?? asked;
  const { changed, least, start } = passRule({
    hollow,
    booked: booking?.hollow_id,
    hollowChange:
      holes.current === own.current
        ? Boolean((booking ?? pair)?.hollow_change)
        : holes.current !== hollow,
    current: holes.current,
    usual: equipment?.cyclesPerBlade ?? DEFAULT_SETTINGS.cyclesPerBlade,
  });
  const passes = Number(draft.passes ?? start);
  const valid =
    Number.isInteger(passes) && passes >= least && passes <= MOST_PASSES;
  const ring = equipment?.rings?.find(({ id }) => id === hollow);
  const usage = ringCycles(passes || 0);
  const short = !correcting && runsShort(ring, usage);

  const fresh = snapshotOf(context);
  const reversing =
    correcting &&
    (booking ? bookingOutcome(booking) === "sharpened" : !!walked?.sharpened);
  const ringChanged =
    !reversing &&
    (seen.epoch !== fresh.epoch ||
      seen.id !== fresh.id ||
      seen.rings[hollow] !== fresh.rings[hollow]);
  // A ring that was short and has been replaced is the one to record on.
  const wasShort = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the ring moves
  useEffect(() => {
    if (!ringChanged) wasShort.current = short;
    else if (wasShort.current && !short) setSeen(fresh);
  }, [short, ringChanged]);
  // While the saved hollows are being read, the old ones on screen are not a change.
  const hollowsChanged =
    !rereading &&
    (seen.current !== fresh.current || seen.preferred !== fresh.preferred);
  const refused = write.error instanceof ApiError ? write.error : undefined;
  const unconfirmed = write.isError && !(refused && refused.status < 500);
  const reread = () => {
    write.reset();
    void client.invalidateQueries({ queryKey: workspaceKey(guild) });
    void work.profile.refetch();
  };
  const retry = { label: "Try again", run: reread };
  // Set by the press itself: the write says that it runs a moment later.
  const [pressed, setPressed] = useState(false);
  const busy = pressed || write.isPending;
  const sent = busy || saved;
  // A read that failed or waits for a signal says nothing of the hollows.
  const unread =
    !sent && (!!work.profile.error || (rereading && work.profile.isPaused));
  const moved = movedUnder({
    sent,
    gone,
    reservation: !!work.changed || !work.confirmed,
    ring: ringChanged,
    hollows: hollowsChanged && !unread,
  });
  const trouble: Trouble | undefined = unconfirmed
    ? {
        said: refusalWords(write.error),
        fix: { label: "Try again", run: () => void again() },
      }
    : refused?.status === 401
      ? { said: "Session expired.", fix: "sign-in" }
      : stop
        ? stop
        : moved === "gone"
          ? // Moved or cancelled: reading again cannot bring it back.
            { said: "This reservation changed" }
          : moved === "reservation"
            ? {
                said: "This reservation changed",
                fix: { label: "Use latest", run: reread },
              }
            : moved === "ring"
              ? {
                  said: "Ring changed",
                  fix: {
                    label: "Use current ring",
                    run: () => {
                      write.reset();
                      setSeen(fresh);
                    },
                  },
                }
              : unread
                ? { said: "Couldn’t load this pair", fix: retry }
                : moved === "hollows"
                  ? {
                      said: "Hollows changed",
                      fix: {
                        label: "Use latest",
                        run: () => {
                          write.reset();
                          setEdited(undefined);
                          setSeen(fresh);
                        },
                      },
                    }
                  : refused
                    ? {
                        said: refused.message,
                        fix: FINAL.test(refused.message) ? undefined : retry,
                      }
                    : undefined;
  const locked = sent || rereading || !!trouble;

  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // A second press can come before the first has locked the buttons.
  const sending = useRef(false);
  async function send(
    input: object,
    outcome: "sharpened" | "skipped" | "hollows",
  ) {
    if (sending.current) return;
    sending.current = true;
    setPressed(true);
    let tried: Attempt | undefined;
    try {
      const request = requestOf(tries?.get(player), outcome, name, input);
      tried = request.tried ?? tries?.get(player);
      if (request.tried) tries?.set(player, request.tried);
      const result = (await write.mutateAsync(request.input)) as {
        completedAt?: number;
        profile?: ProfileContext["profile"];
      };
      if (outcome === "hollows") {
        if (result.profile) {
          const { current_hollow, preferred_hollow } = result.profile;
          setSeen((was) => ({
            ...was,
            current: current_hollow,
            preferred: preferred_hollow,
          }));
        }
        toast("Hollows saved.", "success", { scope: `pair-${player}` });
        setRereading(true);
        void work.profile.refetch().then(() => {
          if (!here.current) return;
          setEdited(undefined);
          setRereading(false);
        });
        return;
      }
      tries?.delete(player);
      setSaved(true);
      feel("success");
      onDone(outcome, result.completedAt);
    } catch (error) {
      if (lostAnswer(error)) {
        if (tried && outcome !== "hollows") {
          tried.failed = true;
          tried.error = error;
        }
      } else if (error instanceof ApiError) {
        tries?.delete(player);
        // A refusal often means the ring or the hollows moved on: read which.
        if (error.status !== 401) void work.profile.refetch();
      }
      feel("failure");
      if (!here.current)
        toast(`${name}, not saved`, "error", { scope: `pair-${player}` });
    } finally {
      sending.current = false;
      setPressed(false);
    }
  }
  // A lost answer may follow a record that was made: the same request is sent, word for word.
  const again = () => {
    const input = write.variables as { action?: string; pairs?: number };
    return send(
      input,
      input.action === "profile-hollows"
        ? "hollows"
        : input.pairs === 0
          ? "skipped"
          : "sharpened",
    );
  };
  const record = (skipped: boolean) =>
    void send(
      recordInput({
        player,
        booking,
        eventId: event?.id,
        walkedAt: walked?.completedAt,
        skipped,
        correct: correcting,
        hollow,
        passes,
        changed,
        equipment,
        holes,
        profile,
        // A Walk-in with no session has nowhere to keep a note.
        note: event ? draft.note : undefined,
      }),
      skipped ? "skipped" : "sharpened",
    );
  const saveHollows = () =>
    void send(
      {
        action: "profile-hollows",
        profileId: player,
        currentHollow: holes.current,
        preferredHollow: holes.preferred,
        expectedCurrentHollow: profile.current_hollow,
        expectedPreferredHollow: profile.preferred_hollow,
      },
      "hollows",
    );
  const at =
    booking && event
      ? {
          slot: event.startsAt + booking.slot * event.slotMinutes * 60,
          arrival: reservationArrival(
            event.startsAt,
            booking,
            event.slotMinutes,
          ),
        }
      : undefined;
  return {
    pair,
    booking,
    at,
    asked,
    hollow,
    changed,
    least,
    passes,
    valid,
    ring,
    usage,
    short,
    left: ring && ring.remaining - usage,
    own,
    holes,
    known,
    edited: !!edited,
    /** The hollow or the passes were set to something other than what was asked. */
    moved:
      (draft.hollow !== undefined && draft.hollow !== asked) ||
      (draft.passes !== undefined && Number(draft.passes) !== start),
    editHoles: (next: Partial<typeof own>) => {
      write.reset();
      setEdited({ ...holes, ...next });
    },
    trouble,
    saved,
    locked,
    busy,
    record,
    saveHollows,
    draft,
    keep,
  };
}
export type PairWork = ReturnType<typeof usePairWork>;
