import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { DoorOpen, Map as MapIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { ROOM_MAX } from "../../src/copy";
import { rinkGuideFor } from "../../src/core/rink-guides";
import type { TeamRoom } from "../../src/team/rink/room";
import { ApiError } from "../client";
import { Task } from "../shell/side";
import { Button, Form, TextField, toast } from "../ui";
import { useMutationPost } from "../use-write";
import { EventRink } from "./event";
import { currentRoomName, type DisplayRoom, roomOrigin } from "./room";

export type RoomContext = {
  guild: string;
  gameId: string;
  team: string;
  csrf: string;
  room?: TeamRoom;
  scheduleRoom?: string | null;
  refresh: QueryKey[];
};

export function RoomForm({
  context,
  room,
  close,
}: {
  context: RoomContext;
  room: TeamRoom;
  close: () => void;
}) {
  const { gameId, guild, team, csrf, refresh } = context;
  const client = useQueryClient();
  const send = useMutationPost("/api/player/action", guild, csrf);
  const [original] = useState(room);
  const [value, update] = useState(original.label ?? "");
  const [error, fail] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const form = useId();
  const stale = original.revision !== room.revision || !room.canReport;
  const label =
    original.source === "team" || original.label ? "Update room" : "Share room";
  async function save(event: FormEvent) {
    event.preventDefault();
    if (stale || lock.current || !value.trim()) return;
    lock.current = true;
    setPending(true);
    fail("");
    const scope = `room:${guild}:${gameId}`;
    try {
      const result = await send<{ room: TeamRoom }>(
        {
          action: "report-room",
          gameId,
          room: value.trim(),
          revision: original.revision,
        },
        scope,
        scope,
      );
      toast(
        result.room.source === "team"
          ? "Room shared"
          : currentRoomName(result.room),
        "success",
        scope,
      );
      close();
    } catch (error) {
      fail(
        error instanceof ApiError
          ? error.message
          : "Couldn’t share the room. Try again.",
      );
    } finally {
      lock.current = false;
      setPending(false);
      for (const queryKey of refresh)
        void client.invalidateQueries({ queryKey });
    }
  }
  return (
    <Task
      title={label}
      onClose={close}
      busy={pending}
      footer={
        <>
          <Button disabled={pending} onClick={close}>
            {stale ? "Close" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form={form}
            variant="primary"
            disabled={stale || pending || !value.trim()}
          >
            {label}
          </Button>
        </>
      }
    >
      <Form id={form} onSubmit={save} className="rg-report-form">
        <TextField
          label="Room number or name"
          value={value}
          required
          autoComplete="off"
          maxLength={ROOM_MAX}
          disabled={pending || stale}
          onChange={(e) => {
            update(e.target.value);
            fail("");
          }}
          error={stale ? undefined : error}
        />
        <p>
          {team || "Your team"} will see this room and your name for this game.
        </p>
        {stale && (
          <p role="status">
            {roomOrigin(room) || "Room changed"} · {currentRoomName(room)}
          </p>
        )}
      </Form>
    </Task>
  );
}

export function RoomReport({ context }: { context: RoomContext }) {
  const [open, setOpen] = useState(false);
  const { room } = context;
  if (!room) return null;
  return (
    <>
      {room.canReport && (
        <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {room.label ? "Update room" : "Share room"}
        </Button>
      )}
      {open && (
        <RoomForm
          key={context.gameId}
          context={context}
          room={room}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Past games can still have a posted assignment. Only ask someone
 * arriving for a current game to look at the screens. */
export function displayRoom({
  room,
  scheduleRoom,
}: Pick<RoomContext, "room" | "scheduleRoom">): DisplayRoom | undefined {
  if (room) return room.label || room.canReport ? room : undefined;
  if (scheduleRoom !== undefined) return { label: scheduleRoom };
}

export function GuideLabel() {
  return (
    <>
      <MapIcon aria-hidden="true" size={17} />
      Rink guide
    </>
  );
}
export function RinkActions({
  context,
  rink,
  link,
  compact = false,
}: {
  context: RoomContext;
  rink?: string | null;
  link: ReactNode;
  compact?: boolean;
}) {
  const guide = rinkGuideFor(rink);
  const room = displayRoom(context);
  const origin = room?.label ? roomOrigin(room) : "";
  const report = room &&
    (compact || origin || !room.label || context.room?.canReport) && (
      <div className="rg-game-actions">
        {compact ? (
          <>
            <DoorOpen size={18} aria-hidden />
            <span aria-live="polite">
              <strong>{currentRoomName(room)}</strong>
              {origin && <span>{origin}</span>}
            </span>
          </>
        ) : (
          <span aria-live="polite">
            {room.label ? origin : (guide?.checkIn ?? "Check the screens.")}
          </span>
        )}
        <RoomReport context={context} />
      </div>
    );
  if (!guide || !rink) return report;
  if (compact)
    return <EventRink compact rink={rink} game={{ room, report, link }} />;
  return (
    <div className="app-content rg-game-venue">
      <EventRink rink={rink} game={{ room, report, link }} />
    </div>
  );
}
