import { useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  NO_SUBS,
  ordinal,
  POSITION_GROUP_NAMES,
  POSITION_NAMES,
  SUB_ADD,
  SUB_DOWN,
  SUB_NOT_SAVED,
  SUB_REMOVE,
  SUB_UP,
  subAddAs,
  subMove,
  subMoved,
  subRemove,
} from "../../../../src/copy";
import { Segmented } from "../../../team/segmented";
import { Button, Empty, Failure, InFlight, Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { PageSheet } from "../../page-actions";
import { readFailure } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { Jersey } from "../parts";
import { useRallyQueues } from "../queues";
import {
  isListPayload,
  type ListedSub,
  moveWithin,
  nextVersion,
  withQueued,
} from "../sub-list";
import { HeldNotice, UnclaimedSubs } from "../sub-parts";
import { type Mate, useSubsRead } from "../sub-queue";

export const title = "Subs";

const ORDER = ["G", "C", "W", "D"] as const;
const POSITIONS = ["C", "W", "D", "G"] as const;

/** The team's ordered subs by position. A change is saved at once through the offline queue. */
export default function Subs({ team, guild }: ViewProps) {
  const online = useOnline();
  const read = useSubsRead(guild, team.id, null);
  const { subs: queue } = useRallyQueues();
  const [moved, setMoved] = useState<string | null>(null);
  const selected = usePageDetail("player");
  const [heard, setHeard] = useState("");
  const form = usePageDetail("detail", ["person"]);
  const { person } = useSearch({ strict: false });
  const mine = useMemo(
    () => queue.ops.filter((op) => isListPayload(op.payload)),
    [queue.ops],
  );
  const queued = useMemo(
    () =>
      mine.map((op) => op.payload as Parameters<typeof withQueued>[2][number]),
    [mine],
  );
  if (read.error || (!read.data && read.isPaused))
    return (
      <Failure
        error={readFailure(read.error, online)}
        retry={() => void read.refetch()}
      />
    );
  if (!read.data) return <Pending page />;

  const list = withQueued(read.data.list, read.data.addable, queued);
  const version = nextVersion(read.data.version, queued);

  const move = (sub: ListedSub, to: number, size: number) => {
    if (to < 0 || to >= size || to === sub.place - 1) return;
    setMoved(sub.personId);
    setHeard(subMoved(sub.name, to + 1));
    void queue.run({
      action: "move",
      personId: sub.personId,
      position: sub.position,
      to: to + 1,
      expectedVersion: version,
    });
  };
  const remove = (sub: ListedSub) => {
    selected.close();
    void queue.run({
      action: "remove",
      personId: sub.personId,
      expectedVersion: version,
    });
  };

  const groups = [
    ...ORDER,
    ...[...new Set(list.map((sub) => sub.position))].filter(
      (position) => !(ORDER as readonly string[]).includes(position),
    ),
  ]
    .map((position) => ({
      position,
      subs: list.filter((sub) => sub.position === position),
    }))
    .filter((group) => group.subs.length);

  const saving = mine.length > 0;
  return (
    <>
      <div className="gd-title">
        <h1>{title}</h1>
        <Button
          variant="primary"
          onClick={() =>
            form.open("add", { player: undefined, person: undefined })
          }
          aria-haspopup="dialog"
        >
          <Plus size={16} aria-hidden /> {SUB_ADD}
        </Button>
      </div>
      {saving &&
        (queue.sending && online ? (
          <InFlight>{SUB_NOT_SAVED}</InFlight>
        ) : (
          <span className="gd-subs-pending" role="status">
            {SUB_NOT_SAVED}
          </span>
        ))}
      {queue.legacy && <UnclaimedSubs />}
      <HeldNotice
        ops={mine}
        held={queue.held}
        discard={(ids) => void queue.queue.remove(ids).then(queue.refresh)}
      />
      <p className="sr-only" aria-live="polite">
        {heard}
      </p>
      {list.length === 0 ? (
        <Empty>{NO_SUBS}</Empty>
      ) : (
        <section
          className="player-panel gd-panel gd-subs"
          aria-label="Subs by position"
        >
          {groups.map((group) => (
            <Group
              key={group.position}
              position={group.position}
              subs={group.subs}
              moved={moved}
              selected={selected.value ?? null}
              onSelect={(id) => (id ? selected.open(id) : selected.close())}
              onMove={move}
              onRemove={remove}
            />
          ))}
        </section>
      )}
      {form.value === "add" && (
        <AddSheet
          people={read.data.addable}
          picked={read.data.addable.find((item) => item.personId === person)}
          onPick={(person) => form.open("add", { person })}
          onClose={form.close}
          onAdd={(who, position) => {
            form.close();
            setMoved(who.personId);
            void queue.run({
              action: "add",
              personId: who.personId,
              position,
              expectedVersion: version,
            });
          }}
        />
      )}
    </>
  );
}

function AddAs({
  picked,
  onAdd,
}: {
  picked: Mate;
  onAdd: (who: Mate, position: string) => void;
}) {
  const [position, setPosition] = useState<string>(picked.positions[0] ?? "W");
  return (
    <>
      <Segmented label={SUB_ADD} hideLabel fill>
        {POSITIONS.map((value) => (
          <Button
            key={value}
            variant={position === value ? "primary" : "secondary"}
            aria-pressed={position === value}
            onClick={() => setPosition(value)}
          >
            {POSITION_NAMES[value]}
          </Button>
        ))}
      </Segmented>
      <Button
        variant="primary"
        aria-label={subAddAs(picked.name, POSITION_NAMES[position as "C"])}
        onClick={() => onAdd(picked, position)}
      >
        {SUB_ADD}
      </Button>
    </>
  );
}

function AddSheet({
  people,
  picked,
  onPick,
  onClose,
  onAdd,
}: {
  people: Mate[];
  picked?: Mate;
  onPick: (person: string) => void;
  onClose: () => void;
  onAdd: (who: Mate, position: string) => void;
}) {
  const [text, setText] = useState("");
  const query = text.trim().toLowerCase();
  const found = people.filter(
    (who) =>
      !query ||
      who.name.toLowerCase().includes(query) ||
      who.numeral === query.replace("#", ""),
  );
  return (
    <PageSheet title={picked ? picked.name : SUB_ADD} onClose={onClose}>
      {picked ? (
        <AddAs key={picked.personId} picked={picked} onAdd={onAdd} />
      ) : (
        <>
          <input
            type="search"
            aria-label="Name or number"
            placeholder="Name or number"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {found.length === 0 ? (
            <Empty>
              {people.length ? "No players match." : "No players available."}
            </Empty>
          ) : (
            <div className="player-panel">
              <ul className="player-rows">
                {found.map((who) => (
                  <li className="player-row" key={who.personId}>
                    <button
                      type="button"
                      className="player-row-label"
                      onClick={() => onPick(who.personId)}
                    >
                      <Jersey number={who.numeral} />
                      <span className="player-name">
                        <strong>
                          {who.name}
                          {who.positions[0] && (
                            <span className="gd-pos">{who.positions[0]}</span>
                          )}
                        </strong>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </PageSheet>
  );
}

function Group({
  position,
  subs,
  moved,
  selected,
  onSelect,
  onMove,
  onRemove,
}: {
  position: string;
  subs: ListedSub[];
  moved: string | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onMove: (sub: ListedSub, to: number, size: number) => void;
  onRemove: (sub: ListedSub) => void;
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
      if (commit && end && sub) save(sub, end.to, rows.length);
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
                onMove(sub, sub.place - 1 + step, subs.length);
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
              <Jersey number={sub.numeral} />
              <span className="player-name">
                <strong>{sub.name}</strong>
              </span>
            </button>
            {selected === sub.personId && (
              <span className="gd-sub-moves">
                <Button
                  variant="quiet"
                  aria-label={subMove(sub.name, "up")}
                  disabled={at === 0}
                  onClick={() => onMove(sub, at - 1, subs.length)}
                >
                  {SUB_UP}
                </Button>
                <Button
                  variant="quiet"
                  aria-label={subMove(sub.name, "down")}
                  disabled={at === shown.length - 1}
                  onClick={() => onMove(sub, at + 1, subs.length)}
                >
                  {SUB_DOWN}
                </Button>
                <Button
                  variant="quiet"
                  aria-label={subRemove(sub.name)}
                  onClick={() => onRemove(sub)}
                >
                  {SUB_REMOVE}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
