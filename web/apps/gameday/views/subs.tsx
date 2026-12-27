import { useLocation, useRouter } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, Phone, Share2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  AddButton,
  Foot,
  Group,
  IconButton,
  ListRow,
  Plate,
  RowList,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { paintProps } from "../../../../packages/ui/src/paint";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  ASK_AWAY,
  ASK_REQUESTS_OFF,
  NO_SUBS,
  ordinal,
  POSITION_GROUP_NAMES,
  POSITION_NAMES,
  SUB_ADD,
  SUB_NOBODY,
  SUB_NOT_SAVED,
  SUB_REMOVE,
  SUBS,
  subAddAs,
  subFree,
  subMove,
  subMoved,
  subRemove,
} from "../../../../src/copy";
import { APP_NAMES } from "../../../../src/core/app-names";
import { type Look, lookOf } from "../../../parts/season/look";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  InFlight,
  Pending,
  toast,
} from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { SHARED, useSharePage } from "../../page-actions";
import { readFailure } from "../data";
import { firstName } from "../day/words";
import { useOnline, type ViewProps } from "../gameday";
import { useContact } from "../phone";
import { PickMate } from "../pick-mate";
import { useRallyQueues } from "../queues";
import {
  isListPayload,
  type ListedSub,
  moveWithin,
  nextVersion,
  withQueued,
} from "../sub-list";
import { HeldNotice, UnclaimedSubs, whenWords } from "../sub-parts";
import { type Mate, useSubGame, useSubsRead } from "../sub-queue";
import styles from "./subs.css?url";
import { fieldPaint, TeamField } from "./team-field";

export const title = "Subs";

const ORDER = ["G", "C", "W", "D"] as const;
const POSITIONS = ["C", "W", "D", "G"] as const;
const groupName = (position: string) =>
  POSITION_GROUP_NAMES[position as keyof typeof POSITION_GROUP_NAMES] ??
  position;

/** The team's ordered subs by position. A change is saved at once through the offline queue. */
export default function Subs({
  team,
  guild,
  rest,
  onClose: close,
}: Pick<ViewProps, "team" | "guild"> & {
  /** Below the list: "add", "add/<person>" or a sub. */
  rest: string;
  onClose: () => void;
}) {
  const online = useOnline();
  // What the list knows of a person today is known for the game that comes next.
  const { game, home } = useSubGame(guild, team.id);
  // Read once, for that game: without one known yet, the list waits for it.
  const read = useSubsRead(
    guild,
    team.id,
    game?.id ?? null,
    game !== undefined || !!home.error,
  );
  // The list never asks while the game it waits for has no signal to come by.
  const stopped = !home.data && home.isPaused;
  const { subs: queue } = useRallyQueues();
  const [moved, setMoved] = useState<string | null>(null);
  const [heard, setHeard] = useState("");
  /** A step inside the side is depth in its path. */
  const side = usePageDetail("side");
  const [step = "", person] = rest.split("/");
  const adding = step === "add";
  const toList = () => side.back("subs");
  // Add sub is offered on Find sub's side too: its way back is that side.
  const from = useLocation({ select: (at) => at.state.pageDetail?.from });
  const history = useRouter().history;
  const leaveAdd =
    from && !from.startsWith("subs") ? () => history.back() : toList;
  const mine = useMemo(
    () => queue.ops.filter((op) => isListPayload(op.payload)),
    [queue.ops],
  );
  const queued = useMemo(
    () =>
      mine.map((op) => op.payload as Parameters<typeof withQueued>[2][number]),
    [mine],
  );
  const list = read.data
    ? withQueued(read.data.list, read.data.addable, queued)
    : [];
  const version = read.data ? nextVersion(read.data.version, queued) : 0;

  const move = async (sub: ListedSub, to: number, size: number) => {
    if (to < 0 || to >= size || to === sub.place - 1) return;
    setMoved(sub.personId);
    setHeard(subMoved(sub.name, to + 1));
    const from = sub.place - 1;
    await queue.run(
      {
        action: "move",
        personId: sub.personId,
        position: sub.position,
        to: to + 1,
        expectedVersion: version,
      },
      () =>
        toast(`${firstName(sub.name)} is asked ${ordinal(to + 1)}`, "success", {
          undo: () => latest.current.back(sub.personId, from),
        }),
    );
  };
  // Undo is pressed later: it goes by the list as it stands then.
  const latest = useRef({ back: (_id: string, _to: number) => {} });
  latest.current.back = (id, to) => {
    const sub = list.find((row) => row.personId === id);
    if (!sub) return;
    setMoved(id);
    setHeard(subMoved(sub.name, to + 1));
    void queue.run({
      action: "move",
      personId: id,
      position: sub.position,
      to: to + 1,
      expectedVersion: version,
    });
  };
  const remove = (sub: ListedSub) => {
    toList();
    void queue.run({
      action: "remove",
      personId: sub.personId,
      expectedVersion: version,
    });
  };

  const facts = new Map<string, string>();
  if (read.data && game && game.startsAt > read.dataUpdatedAt / 1000)
    for (const kind of ["goalie", "skater"] as const)
      for (const who of read.data.candidates[kind])
        if (who.out) facts.set(`${kind}:${who.personId}`, ASK_AWAY);
        else if (who.off)
          facts.set(`${kind}:${who.personId}`, ASK_REQUESTS_OFF);
        else if (who.availableUntil)
          facts.set(
            `${kind}:${who.personId}`,
            subFree(
              whenWords(
                who.availableUntil,
                read.data.timeZone,
                read.dataUpdatedAt / 1000,
              ),
            ),
          );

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

  const page = (children: ReactNode, footer?: ReactNode, over?: ReactNode) => (
    <Task
      sheet={SHARED.sheet}
      title={SUBS}
      paint={fieldPaint(team)}
      // Beside the page both hear Escape: with something over the list it goes back to it.
      onClose={over ? toList : close}
      footer={footer}
      over={over}
    >
      <Styles href={styles} />
      <div className="rally-subs">{children}</div>
    </Task>
  );
  if (!read.data && (read.error || read.isPaused || stopped))
    return page(
      <Failure
        error={readFailure(read.error, online, "Couldn’t load subs")}
        retry={() => void (stopped ? home : read).refetch()}
      />,
    );
  if (!read.data) return page(<Pending />);

  const open = list.find((sub) => sub.personId === step);
  return page(
    <>
      {mine.length > 0 &&
        online &&
        (queue.sending ? (
          <InFlight>{SUB_NOT_SAVED}</InFlight>
        ) : (
          <span className="rally-subs__pending" role="status">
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
      {list.length === 0 && (
        <TeamField team={team} line={NO_SUBS} art="bench" />
      )}
      {groups.map((group) => (
        <Order
          key={group.position}
          position={group.position}
          subs={group.subs}
          moved={moved}
          facts={facts}
          onOpen={(id) => side.open(`subs/${id}`)}
          onMove={(...args) => void move(...args)}
        />
      ))}
    </>,
    <Foot className="rally-subs__do">
      <AddButton
        variant="primary"
        size="big"
        wide
        onClick={() => side.open("subs/add")}
        aria-haspopup="dialog"
      >
        {SUB_ADD}
      </AddButton>
    </Foot>,
    adding ? (
      <AddSub
        people={read.data.addable}
        picked={read.data.addable.find((item) => item.personId === person)}
        onPick={(person) =>
          side.open(person ? `subs/add/${person}` : "subs/add")
        }
        onClose={leaveAdd}
        onAdd={(who, position) => {
          toList();
          setMoved(who.personId);
          void queue.run({
            action: "add",
            personId: who.personId,
            position,
            expectedVersion: version,
          });
        }}
      />
    ) : (
      open && (
        <Person
          key={open.personId}
          sub={open}
          guild={guild}
          team={team.id}
          look={lookOf(team, true)}
          onClose={toList}
          onRemove={() => remove(open)}
        />
      )
    ),
  );
}

/** One sub: call him, or take him off the list. */
function Person({
  sub,
  guild,
  team,
  look,
  onClose,
  onRemove,
}: {
  sub: ListedSub;
  guild: string;
  team: string;
  look: Look;
  onClose: () => void;
  onRemove: () => void;
}) {
  const { contact } = useContact(guild, team, sub.personId);
  const [sure, setSure] = useState(false);
  return (
    <Task
      sheet={SHARED.sheet}
      title={sub.name}
      paint={look.hero}
      onClose={onClose}
      footer={
        <Foot className="rally-subs__do">
          {contact?.phone && (
            <a
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
              href={`tel:${contact.phone}`}
            >
              <Phone aria-hidden /> Call {firstName(sub.name)}
            </a>
          )}
          <Button
            size="big"
            wide
            aria-label={subRemove(sub.name)}
            onClick={() => setSure(true)}
          >
            {SUB_REMOVE}
          </Button>
        </Foot>
      }
    >
      <div className="layer-fill rally-subs__fill">
        <div className="rally-subs__card" {...paintProps(look.hero)}>
          <p>
            Asked <b>{ordinal(sub.place)}</b>{" "}
            <span>
              {POSITION_NAMES[sub.position as keyof typeof POSITION_NAMES] ??
                sub.position}
            </span>
          </p>
          <Sweater number={sub.numeral} name={sub.name} colors={look.dark} />
        </div>
      </div>
      {sure && (
        <ConfirmDialog
          title={`${subRemove(firstName(sub.name))}?`}
          confirm={SUB_REMOVE}
          cancel="Keep sub"
          tone="danger"
          onConfirm={onRemove}
          onClose={() => setSure(false)}
        >
          They stop getting asked for this team.
        </ConfirmDialog>
      )}
    </Task>
  );
}

/** Who can be added; then as what. */
function AddSub({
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
  const [as, setAs] = useState<{ id: string; position: string }>();
  const position =
    as && as.id === picked?.personId
      ? as.position
      : (picked?.positions[0] ?? "W");
  const invite = useSharePage("/apps/player");
  return (
    <Task
      unshared
      title={picked ? picked.name : SUB_ADD}
      onClose={onClose}
      unsaved={false}
      footer={
        picked && (
          <Foot className="rally-subs__do">
            <Button
              variant="primary"
              size="big"
              wide
              aria-label={subAddAs(
                picked.name,
                POSITION_NAMES[position as "C"],
              )}
              onClick={() => onAdd(picked, position)}
            >
              {SUB_ADD}
            </Button>
          </Foot>
        )
      }
    >
      {picked ? (
        <Slab
          label={SUB_ADD}
          value={position}
          options={POSITIONS.map((value) => ({
            value: value as string,
            label: POSITION_NAMES[value],
          }))}
          onChange={(value) => setAs({ id: picked.personId, position: value })}
        />
      ) : people.length === 0 ? (
        <>
          <Empty
            poster
            action={
              invite && (
                <Button variant="primary" size="big" onClick={invite.share}>
                  <Share2 aria-hidden />
                  {`Share ${APP_NAMES.player}`}
                </Button>
              )
            }
          >
            {SUB_NOBODY}
          </Empty>
          {invite?.dialog}
        </>
      ) : (
        <PickMate
          people={people}
          label={SUB_ADD}
          onPick={(who) => onPick(who.personId)}
        />
      )}
    </Task>
  );
}

/** One position in the order they are asked. The number is the grip. */
function Order({
  position,
  subs,
  moved,
  facts,
  onOpen,
  onMove,
}: {
  position: string;
  subs: ListedSub[];
  moved: string | null;
  /** What is known of a person for the next game. */
  facts: Map<string, string>;
  onOpen: (id: string) => void;
  onMove: (sub: ListedSub, to: number, size: number) => void;
}) {
  const rows = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);

  /** The row the pointer is over, by the middle of each row. */
  const slotAt = (y: number) => {
    const items = rows.current?.querySelectorAll("[data-sub]") ?? [];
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
    <div ref={rows} className="rally-subs__group">
      <Group name={groupName(position)}>
        <RowList
          label={groupName(position)}
          cells={{ check: true, lead: true, action: true }}
        >
          {shown.map((sub, at) => (
            <ListRow
              key={sub.personId}
              item={sub.personId}
              data-sub=""
              data-moved={moved === sub.personId || undefined}
              data-dragging={drag?.id === sub.personId || undefined}
              check={
                <button
                  type="button"
                  className="rally-subs__grip"
                  aria-label={`${sub.name}, ${ordinal(at + 1)}. Drag, or use the arrow keys, to reorder.`}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    setDrag({ id: sub.personId, to: at });
                  }}
                  onKeyDown={(event) => {
                    const step =
                      { ArrowUp: -1, ArrowDown: 1 }[event.key as "ArrowUp"] ??
                      0;
                    if (!step) return;
                    event.preventDefault();
                    onMove(sub, sub.place - 1 + step, subs.length);
                  }}
                >
                  {at + 1}
                </button>
              }
              lead={<Plate name={sub.name} number={sub.numeral} />}
              name={sub.name}
              meta={facts.get(
                `${position === "G" ? "goalie" : "skater"}:${sub.personId}`,
              )}
              open={
                <button type="button" onClick={() => onOpen(sub.personId)} />
              }
              action={
                <span className="gd-moves">
                  <IconButton
                    variant="quiet"
                    label={subMove(sub.name, "up")}
                    disabled={at === 0}
                    onClick={() => onMove(sub, at - 1, subs.length)}
                  >
                    <ChevronUp aria-hidden />
                  </IconButton>
                  <IconButton
                    variant="quiet"
                    label={subMove(sub.name, "down")}
                    disabled={at === shown.length - 1}
                    onClick={() => onMove(sub, at + 1, subs.length)}
                  >
                    <ChevronDown aria-hidden />
                  </IconButton>
                </span>
              }
            />
          ))}
        </RowList>
      </Group>
    </div>
  );
}
