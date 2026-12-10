import { useEffect, useRef, useState } from "react";
import {
  NO_SUB_GAME,
  NO_SUBS,
  ordinal,
  POSITION_GROUP_NAMES,
  SUB_DISCARD,
  SUB_DOWN,
  SUB_HELD,
  SUB_NOT_SAVED,
  SUB_UP,
  SUBS,
  subMove,
} from "../../../../src/copy";
import { ApiError } from "../../../client";
import { Button, Empty, Failure, InFlight, Notice, Pending } from "../../../ui";
import { useOnline, type ViewProps } from "../gameday";
import {
  type SubPerson,
  useSubGame,
  useSubQueue,
  useSubsRead,
} from "../sub-queue";

export const title = "Subs";

const ORDER = ["G", "C", "W", "D"] as const;
type Position = (typeof ORDER)[number];

/** Moves one sub inside their own position; the other positions keep their places in the list. */
export function moveWithin(
  list: SubPerson[],
  position: string,
  from: number,
  to: number,
): SubPerson[] {
  const slots = list.flatMap((sub, at) =>
    sub.position === position ? [at] : [],
  );
  const members = slots.map((at) => list[at] as SubPerson);
  const [moved] = members.splice(from, 1);
  if (!moved || to < 0 || to >= slots.length + 1) return list;
  members.splice(to, 0, moved);
  const next = [...list];
  slots.forEach((slot, at) => {
    next[slot] = members[at] as SubPerson;
  });
  return next;
}

const placed = (list: SubPerson[]): SubPerson[] => {
  const counts = new Map<string, number>();
  return list.map((sub) => {
    const place = (counts.get(sub.position) ?? 0) + 1;
    counts.set(sub.position, place);
    return { ...sub, place };
  });
};

/** The team's ordered subs by position. A move is saved at once through the offline queue. */
export default function Subs({ team, guild, today }: ViewProps) {
  const online = useOnline();
  const { home, game } = useSubGame(guild, team.id);
  const read = useSubsRead(guild, team.id, game?.id ?? null);
  const queue = useSubQueue(
    guild,
    team.id,
    game?.id ?? "",
    read.data?.csrf ?? today.csrf,
    today.viewer?.personId ?? null,
  );
  const [moved, setMoved] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const failure = home.error ?? read.error;
  if (failure)
    return (
      <Failure
        error={
          !online || !(failure instanceof ApiError) || failure.status === 0
            ? new Error("You are offline.")
            : failure
        }
        retry={() => {
          void home.refetch();
          void read.refetch();
        }}
      />
    );
  if (game === null) return <Empty>{NO_SUB_GAME}</Empty>;
  if (!read.data) return <Pending />;

  const mine = queue.ops.filter(
    (op) =>
      (op.payload as { action?: string; team?: string }).action ===
        "sub-list-save" && (op.payload as { team?: string }).team === team.id,
  );
  const names = new Map(read.data.list.map((sub) => [sub.personId, sub.name]));
  const last = mine.at(-1)?.payload as
    | { list: { personId: string; position: string }[] }
    | undefined;
  const list: SubPerson[] = last
    ? placed(
        last.list.map((entry) => ({
          ...entry,
          place: 0,
          name: names.get(entry.personId) ?? "",
        })),
      )
    : read.data.list;
  const held = mine.some((op) => op.opId === queue.held);

  const move = (sub: SubPerson, to: number) => {
    const next = moveWithin(list, sub.position, sub.place - 1, to);
    if (next === list) return;
    setMoved(sub.personId);
    void queue.run({
      action: "sub-list-save",
      list: next.map(({ personId, position }) => ({ personId, position })),
    });
  };

  const groups = [
    ...ORDER,
    ...[...new Set(list.map((sub) => sub.position))].filter(
      (position) => !ORDER.includes(position as Position),
    ),
  ]
    .map((position) => ({
      position,
      subs: list.filter((sub) => sub.position === position),
    }))
    .filter((group) => group.subs.length);

  const saving = mine.length > 0;
  return (
    <section className="player-panel gd-panel gd-subs">
      <header className="gd-panel-head">
        <h2>
          {SUBS}
          <span className="gd-count">{list.length}</span>
        </h2>
        {saving &&
          (queue.sending && online ? (
            <InFlight>{SUB_NOT_SAVED}</InFlight>
          ) : (
            <span className="gd-subs-pending" role="status">
              {SUB_NOT_SAVED}
            </span>
          ))}
      </header>
      {held && (
        <div className="gd-subs-held">
          <Notice tone="warning">{SUB_HELD}</Notice>
          <Button
            variant="quiet"
            onClick={() =>
              void queue.queue
                .remove(mine.map((op) => op.opId))
                .then(queue.refresh)
            }
          >
            {SUB_DISCARD}
          </Button>
        </div>
      )}
      {list.length === 0 ? (
        <Empty>{NO_SUBS}</Empty>
      ) : (
        groups.map((group) => (
          <Group
            key={group.position}
            position={group.position}
            subs={group.subs}
            moved={moved}
            selected={selected}
            onSelect={setSelected}
            onMove={move}
          />
        ))
      )}
    </section>
  );
}

function Group({
  position,
  subs,
  moved,
  selected,
  onSelect,
  onMove,
}: {
  position: string;
  subs: SubPerson[];
  moved: string | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onMove: (sub: SubPerson, to: number) => void;
}) {
  const rows = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const name =
    POSITION_GROUP_NAMES[position as keyof typeof POSITION_GROUP_NAMES] ??
    position;

  /** The row the pointer is over, by the middle of each row. */
  const slotAt = (y: number) => {
    const items = [...(rows.current?.children ?? [])] as HTMLElement[];
    let to = 0;
    items.forEach((item, at) => {
      const box = item.getBoundingClientRect();
      if (y > box.top + box.height / 2) to = at;
    });
    return to;
  };

  // The pointer is followed on the window: a row that moves in the list lets go of any capture.
  const latest = useRef({ drag, subs, onMove, slotAt });
  latest.current = { drag, subs, onMove, slotAt };
  const dragging = drag?.id;
  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      const to = latest.current.slotAt(event.clientY);
      latest.current.drag = { id: dragging, to };
      setDrag({ id: dragging, to });
    };
    const done = (commit: boolean) => {
      const { drag: end, subs: rows, onMove: save } = latest.current;
      const sub = rows.find((row) => row.personId === dragging);
      if (commit && end && sub && end.to !== sub.place - 1) save(sub, end.to);
      setDrag(null);
    };
    const up = () => done(true);
    const cancel = () => done(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [dragging]);

  const shown = drag
    ? moveWithin(
        subs,
        position,
        subs.findIndex((sub) => sub.personId === drag.id),
        drag.to,
      )
    : subs;

  return (
    <div className="gd-section">
      <h3 className="player-group gd-group">
        {name}
        <span className="gd-count">{subs.length}</span>
      </h3>
      <ul className="player-rows" ref={rows}>
        {shown.map((sub, at) => (
          <li
            key={sub.personId}
            className="player-row gd-sub"
            data-moved={moved === sub.personId || undefined}
            data-dragging={drag?.id === sub.personId || undefined}
          >
            <button
              type="button"
              className="gd-grip"
              aria-label={`${sub.name}, ${ordinal(at + 1)}. Drag, or use the arrow keys, to reorder.`}
              onFocus={() => onSelect(sub.personId)}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                onSelect(sub.personId);
                setDrag({ id: sub.personId, to: at });
              }}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowUp"
                    ? -1
                    : event.key === "ArrowDown"
                      ? 1
                      : 0;
                if (!step) return;
                event.preventDefault();
                const to = sub.place - 1 + step;
                if (to >= 0 && to < subs.length) onMove(sub, to);
              }}
            >
              {ordinal(at + 1)}
            </button>
            <button
              type="button"
              className="player-row-label gd-sub-name"
              aria-pressed={selected === sub.personId}
              onClick={() =>
                onSelect(selected === sub.personId ? null : sub.personId)
              }
            >
              <strong>{sub.name}</strong>
            </button>
            {selected === sub.personId && (
              <span className="gd-sub-moves">
                <Button
                  variant="quiet"
                  aria-label={subMove(sub.name, "up")}
                  disabled={at === 0}
                  onClick={() => onMove(sub, at - 1)}
                >
                  {SUB_UP}
                </Button>
                <Button
                  variant="quiet"
                  aria-label={subMove(sub.name, "down")}
                  disabled={at === shown.length - 1}
                  onClick={() => onMove(sub, at + 1)}
                >
                  {SUB_DOWN}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
