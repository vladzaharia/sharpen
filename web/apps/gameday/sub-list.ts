/** The team's sub list as plain data: the shapes the server sends and the moves made to them. */

export type ListedSub = {
  personId: string;
  name: string;
  numeral: string;
  position: string;
  /** One-based, within the position. */
  place: number;
};
export type Mate = {
  personId: string;
  name: string;
  numeral: string;
  positions: string[];
};
export type ListView = { list: ListedSub[]; version: number };

export type ListPayload =
  | {
      action: "move";
      personId: string;
      position: string;
      /** One-based place within the position. */
      to: number;
      expectedVersion: number;
    }
  | {
      action: "add";
      personId: string;
      position: string;
      expectedVersion: number;
    }
  | { action: "remove"; personId: string; expectedVersion: number };

export const isListPayload = (payload: unknown): payload is ListPayload => {
  const action = (payload as { action?: unknown } | null)?.action;
  return action === "move" || action === "add" || action === "remove";
};

/** Numbers each position's subs from 1, in list order. */
export const placed = (list: ListedSub[]): ListedSub[] => {
  const counts = new Map<string, number>();
  return list.map((sub) => {
    const place = (counts.get(sub.position) ?? 0) + 1;
    counts.set(sub.position, place);
    return { ...sub, place };
  });
};

/** Moves one sub to a one-based place inside their own position; the other positions keep their slots. */
export function moveWithin(
  list: ListedSub[],
  position: string,
  from: number,
  to: number,
): ListedSub[] {
  const slots = list.flatMap((sub, at) =>
    sub.position === position ? [at] : [],
  );
  if (from < 0 || from >= slots.length || to < 0 || to >= slots.length)
    return list;
  const members = slots.map((at) => list[at] as ListedSub);
  const [moved] = members.splice(from, 1);
  if (!moved) return list;
  members.splice(to, 0, moved);
  const next = [...list];
  slots.forEach((slot, at) => {
    next[slot] = members[at] as ListedSub;
  });
  return placed(next);
}

/** The list once queued changes are applied in order, so a move shows at once and offline. */
export function withQueued(
  list: ListedSub[],
  addable: Mate[],
  queued: ListPayload[],
): ListedSub[] {
  let next = list;
  for (const change of queued) {
    if (change.action === "remove")
      next = placed(next.filter((sub) => sub.personId !== change.personId));
    else if (change.action === "add") {
      const known =
        next.find((sub) => sub.personId === change.personId) ??
        addable.find((who) => who.personId === change.personId);
      if (!known) continue;
      next = placed([
        ...next.filter((sub) => sub.personId !== change.personId),
        {
          personId: known.personId,
          name: known.name,
          numeral: known.numeral,
          position: change.position,
          place: 0,
        },
      ]);
    } else {
      const from = next.find((sub) => sub.personId === change.personId);
      if (!from) continue;
      next = moveWithin(next, change.position, from.place - 1, change.to - 1);
    }
  }
  return next;
}

/** The version the next queued change must carry: one past the last queued change, else the read's. */
export const nextVersion = (version: number, queued: ListPayload[]) =>
  queued.length ? (queued.at(-1) as ListPayload).expectedVersion + 1 : version;
