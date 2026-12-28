import { useEffect, useMemo, useState } from "react";
import type { SentHead } from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import { eligible, moves, pieceOf } from "./move";
import type { Cuts } from "./place";
import { type Skater, scene } from "./seen";
import type { Look, Moved, Whose } from "./view";

// A pin names one continuous piece of a path in this grant. A shirt number
// (or the person still listed on the bench through a gap) is never an id.
type Picked = {
  id: number;
  piece: number;
  side: Look["side"];
  number: Look["number"];
  kind: Look["kind"];
};
type Draft = { at: number; list: Moved[]; original?: boolean };
type Selection = {
  scope: SentHead;
  seek: number;
  roster?: string;
  selected?: Picked | null;
  pin?: Picked;
  receiver?: Picked;
  draft?: Draft;
};
type Input = {
  head?: SentHead;
  record?: GameRecord;
  cuts?: Cuts;
  look: (id: number, now: number) => Look;
  now: number;
  playing: boolean;
  active: boolean;
  review: boolean;
  seek: number;
  roster?: string;
  follow?: number;
  /** Whom a press at the pause holds: he is the chosen one, and no other. */
  pressed?: number;
  /** Lets him go. */
  release(): void;
  figures: Whose;
  ours?: "a" | "b" | null;
  mine?: number;
};
const none: Moved[] = [];
function matches(a: Picked, b: Picked | undefined) {
  return (
    !!b &&
    a.piece === b.piece &&
    a.side === b.side &&
    a.number === b.number &&
    a.kind === b.kind
  );
}

export function usePassing({
  head,
  record,
  cuts,
  look,
  now,
  playing,
  active,
  review,
  seek,
  roster,
  follow,
  pressed,
  release,
  figures,
  ours,
  mine,
}: Input) {
  const [saved, save] = useState<Selection>();
  const manual = active && !review;
  const state =
    manual && head && saved?.scope === head && saved.seek === seek
      ? saved
      : undefined;
  const draft =
    state?.draft && !playing && Math.abs(state.draft.at - now) < 0.05
      ? state.draft
      : undefined;
  const last = draft?.list.at(-1);
  const moved = draft && !draft.original ? draft.list : none;
  const pick = (id?: number): Picked | undefined => {
    if (id === undefined || !record?.show(id, now)) return;
    const { side, number, kind } = look(id, now);
    return { id, piece: pieceOf(cuts, id, now), side, number, kind };
  };
  const keep = (p?: Picked | null) =>
    p && matches(p, pick(p.id)) ? p : undefined;
  const selected = state?.roster === roster ? state?.selected : undefined;
  const picked = selected === undefined ? follow : keep(selected)?.id;
  const chosen = pressed ?? picked;
  const pin = keep(state?.pin);
  const receiver = keep(state?.receiver);
  const pass = pin?.id;
  const target = receiver?.id;
  const origin = last?.id;
  const found = useMemo(
    () =>
      active && head && record
        ? scene({
            record,
            head,
            now,
            playing,
            look,
            chosen,
            figures,
            moved,
            ours,
            mine,
            cuts,
            review,
            passing: review
              ? undefined
              : { pin: pass, receiver: target, origin },
          })
        : undefined,
    [
      head,
      record,
      active,
      now,
      playing,
      look,
      chosen,
      figures,
      moved,
      ours,
      mine,
      cuts,
      review,
      pass,
      target,
      origin,
    ],
  );
  const pinned =
    !!pin && !!found?.skaters.some((s) => s.id === pass && eligible(s));
  const inspected = found?.targets?.find((lane) => lane.to === target);
  const lostChoice =
    selected !== undefined && selected !== null && picked === undefined;
  const clearReceiver =
    !!state?.receiver && (!receiver || !inspected || playing);
  const clearPin = !!state?.pin && !pinned;
  const changed = !!state?.draft && !draft;
  useEffect(() => {
    if (!saved) return;
    if (!state) {
      save(undefined);
      return;
    }
    if (
      clearPin ||
      clearReceiver ||
      lostChoice ||
      changed ||
      state.roster !== roster
    )
      save({
        ...state,
        roster,
        draft,
        selected: lostChoice ? null : selected,
        pin: clearPin ? undefined : state.pin,
        receiver:
          clearPin || clearReceiver || state.roster !== roster
            ? undefined
            : state.receiver,
      });
  }, [
    saved,
    state,
    clearPin,
    clearReceiver,
    lostChoice,
    changed,
    selected,
    roster,
    draft,
  ]);
  const set = (more: Partial<Selection>) => {
    if (head && manual) save({ scope: head, seek, ...state, roster, ...more });
  };
  const choose = (id?: number) => {
    release();
    set({
      selected: pick(id) ?? null,
      ...(!pinned && { receiver: undefined }),
    });
  };
  const move = (one?: Moved) => {
    if (playing || draft?.original) return;
    set({ draft: one ? { at: now, list: moves(moved, one) } : undefined });
  };
  const panel =
    manual && !playing && found
      ? {
          found,
          pinned,
          inspected,
          ours,
          choose,
          togglePin: () =>
            set({
              pin: pinned ? undefined : pick(found.passer?.id),
              receiver: undefined,
            }),
          inspect: (id: number) =>
            set({ receiver: target === id ? undefined : pick(id) }),
          original: draft?.original ?? false,
          compare: draft
            ? (original: boolean) => set({ draft: { ...draft, original } })
            : undefined,
          back: () => set({ draft: undefined }),
        }
      : undefined;
  return {
    found,
    moved,
    chosen,
    choose,
    move,
    panel,
    last,
    draft,
    /** Whoever was chosen before a press. */
    drop: () => selected !== undefined && set({ selected: undefined }),
    clear: () => save(undefined),
  };
}

export type Passing = NonNullable<ReturnType<typeof usePassing>["panel"]>;
export function initials(one: Skater, peers: readonly Skater[]) {
  const { number, kind } = one.look;
  const label =
    number === null
      ? kind === "goalie"
        ? "Goalie"
        : "Player"
      : String(number);
  const tied = peers.filter(
    (p) =>
      p.look.side === one.look.side &&
      p.look.number === number &&
      (number !== null || p.look.kind === kind),
  );
  return tied.length <= 1
    ? label
    : label + ", " + (tied.findIndex((p) => p.id === one.id) + 1);
}
