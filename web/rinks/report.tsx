import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { Map as MapIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { ROOM_MAX } from "../../src/copy";
import { rinkGuideFor } from "../../src/core/rink-guides";
import type { TeamRoom } from "../../src/team/rink/room";
import { ApiError } from "../client";
import { Button, Form, Modal, TextField, toast } from "../ui";
import { useMutationPost } from "../use-write";
import reportStyles from "./report.css?url";
import { currentRoomName, roomOrigin } from "./room";

export type RoomContext = {
  guild: string;
  gameId: string;
  team: string;
  csrf: string;
  room?: TeamRoom;
  refresh: QueryKey[];
};

function RoomForm({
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
  const field = useRef<HTMLInputElement>(null);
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
    <Modal title={label} onClose={close} busy={pending} initialFocus={field}>
      <link rel="stylesheet" href={reportStyles} precedence="room" />
      <Form onSubmit={save} className="rg-report-form">
        <TextField
          label="Room number or name"
          value={value}
          ref={field}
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
        <p>{team || "Your team"} will see this room for this game.</p>
        {stale && (
          <p role="status">
            {roomOrigin(room) || "Room changed"} · {currentRoomName(room)}
          </p>
        )}
        <div>
          <Button disabled={pending} onClick={close}>
            {stale ? "Close" : "Cancel"}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={stale || pending || !value.trim()}
          >
            {label}
          </Button>
        </div>
      </Form>
    </Modal>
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
}: {
  context: RoomContext;
  rink?: string | null;
  link: ReactNode;
}) {
  const guide = rinkGuideFor(rink);
  const room = context.room;
  const report = room && (room.canReport || room.source);
  if (!guide && !report) return null;
  return (
    <div className="rg-game-actions">
      <link rel="stylesheet" href={reportStyles} precedence="room" />
      {guide && link}
      {room && (
        <span aria-live="polite">
          {room.label
            ? roomOrigin(room)
            : room.canReport
              ? (guide?.checkIn ?? "Check the screens.")
              : null}
        </span>
      )}
      <RoomReport context={context} />
    </div>
  );
}
