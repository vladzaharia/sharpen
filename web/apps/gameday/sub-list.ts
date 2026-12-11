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

export type Waiting = { opId: string; payload: ListPayload };
export type Rebased = {
  /** Still to send, each carrying the version it now expects. */
  keep: Waiting[];
  /** Already true of the list: nothing to send, nothing to say. */
  settled: string[];
  /** Cannot apply any more: the person is told. */
  lost: Waiting[];
};

/** Whether the list already shows what this change would make. */
export function applied(list: ListedSub[], change: ListPayload): boolean {
  const at = list.find((sub) => sub.personId === change.personId);
  if (change.action === "remove") return !at;
  if (change.action === "add") return at?.position === change.position;
  return at?.position === change.position && at.place === change.to;
}

/** A move needs the person in that position and a place inside it. */
const possible = (list: ListedSub[], change: ListPayload) => {
  if (change.action !== "move") return true;
  const group = list.filter((sub) => sub.position === change.position);
  return (
    group.some((sub) => sub.personId === change.personId) &&
    change.to >= 1 &&
    change.to <= group.length
  );
};

/**
 * The changes still waiting, set against the server's latest list. A change the list already
 * shows is settled, one that cannot apply is lost, and the rest keep their order, each carrying
 * the version the server will hold once the ones before it have been saved. A settled or lost
 * change does not move the version, as on the server.
 */
export function rebase(
  current: ListView,
  addable: Mate[],
  waiting: Waiting[],
): Rebased {
  const out: Rebased = { keep: [], settled: [], lost: [] };
  let list = current.list;
  let version = current.version;
  for (const entry of waiting) {
    if (applied(list, entry.payload)) out.settled.push(entry.opId);
    else if (!possible(list, entry.payload)) out.lost.push(entry);
    else {
      out.keep.push({
        opId: entry.opId,
        payload: { ...entry.payload, expectedVersion: version },
      });
      version += 1;
      list = withQueued(list, addable, [entry.payload]);
    }
  }
  return out;
}
