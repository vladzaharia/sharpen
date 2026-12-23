import { Link } from "@tanstack/react-router";
import { ChevronRight, Megaphone, PartyPopper } from "lucide-react";
import {
  Action,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import {
  EVENT_ADD,
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_TO_SEND,
} from "../../../../src/copy";
import { clock, dayLabel } from "../../../team/format";
import { Badge, Button, Notice } from "../../../ui";
import { type AnnouncementChange, waitingForGame } from "../announcement-queue";
import { reviewReason } from "../event-model";
import type { useTeamEvents } from "../events";
import { useRallyQueues } from "../queues";
import { useDay, useNight } from "./context";
import { useGameLink } from "./parts";

type TeamEvents = ReturnType<typeof useTeamEvents>;
const EDITED = { lead: true, action: true };

const toTeam = (game: { id: string; teamId: string }) => ({
  gameId: game.id,
  team: game.teamId,
  audience: "team" as const,
});

/** What the team has been told and what it does around the game, with the way to change both. */
export function Said({ events }: { events: TeamEvents }) {
  const { zone, now } = useDay();
  const { game, announce } = useNight();
  const { announcements } = useRallyQueues();
  const open = useGameLink(game);
  const at = (seconds: number) =>
    dayLabel(seconds, zone) === dayLabel(now, zone)
      ? clock(seconds, zone)
      : `${dayLabel(seconds, zone)}, ${clock(seconds, zone)}`;
  const waiting = announcements.offline.ops.filter(
    ({ opId, payload }) =>
      opId !== announcements.offline.sending &&
      waitingForGame(payload, game.teamId, game.id),
  );
  const target = toTeam(game);
  /** A plate only when no two people have this name. */
  const author = (by: string | null) => {
    const named = game.people.filter(({ name }) => name === by);
    return named.length === 1 ? (
      <Plate number={named[0]?.number} />
    ) : (
      <Megaphone aria-hidden />
    );
  };
  const check = events.rows.find(
    ({ event, pending }) =>
      !pending && !event.cancelled && reviewReason(event.game),
  );
  return (
    <Group>
      <RowList label="Announcements and team events" cells={EDITED}>
        {/* The newest here; the rest are behind "All announcements". */}
        {(game.announcements ?? []).slice(0, 1).map((note) => (
          <ListRow
            key={note.id}
            lead={author(note.by)}
            name={note.text}
            meta={at(note.updatedAt)}
            action={
              <Button
                aria-label={`Edit announcement ${note.text}`}
                aria-haspopup="dialog"
                disabled={waiting.some(
                  ({ payload }) =>
                    (payload as { announcementId?: string }).announcementId ===
                    note.id,
                )}
                onClick={() =>
                  announce({
                    ...target,
                    announcementId: note.id,
                    expectedVersion: note.version,
                    action: "announcement-edit",
                    text: note.text,
                  })
                }
              >
                Edit
              </Button>
            }
          />
        ))}
        {waiting.map(({ opId, payload }) => {
          const change = payload as AnnouncementChange;
          return (
            <ListRow
              key={opId}
              lead={<Megaphone aria-hidden />}
              name={"text" in change ? change.text : "Remove announcement"}
              meta={EVENT_TO_SEND}
            />
          );
        })}
        {events.rows.map(({ event, pending }) => (
          <ListRow
            key={event.id}
            lead={<PartyPopper aria-hidden />}
            name={`${event.title}, ${at(event.startsAt)}`}
            meta={
              pending ? (
                EVENT_TO_SEND
              ) : event.cancelled ? (
                <Badge>{EVENT_CANCELLED_BADGE}</Badge>
              ) : event.counts ? (
                `${event.counts.in} going`
              ) : undefined
            }
            open={
              pending || event.cancelled ? undefined : (
                <button
                  type="button"
                  onClick={() => events.replies(event.id)}
                />
              )
            }
            action={
              event.cancelled ? undefined : (
                <Button
                  aria-label={`${EVENT_EDIT} ${event.title}`}
                  aria-haspopup="dialog"
                  disabled={pending}
                  onClick={() => events.edit(event.id)}
                >
                  {EVENT_EDIT_ROW}
                </Button>
              )
            }
          />
        ))}
        <ListRow
          lead={<Megaphone aria-hidden />}
          name="All announcements"
          open={<Link {...open("game")} />}
          action={<ChevronRight size={18} aria-hidden />}
        />
      </RowList>
      {check && (
        <Notice tone="warning">
          {reviewReason(check.event.game)} · Check the event time
        </Notice>
      )}
      {events.pendingLink && <Notice>Event link · {EVENT_TO_SEND}</Notice>}
      {events.denied && events.failure}
      {events.layers}
    </Group>
  );
}

/** The ways to tell the team something new. */
export function SaidActions({ events }: { events: TeamEvents }) {
  const { game, announce } = useNight();
  return (
    <>
      <Action
        sign={<Megaphone aria-hidden />}
        aria-haspopup="dialog"
        onClick={() =>
          announce({ ...toTeam(game), action: "announcement-add", text: "" })
        }
      >
        Announce
      </Action>
      <Action
        sign={<PartyPopper aria-hidden />}
        aria-haspopup="dialog"
        disabled={events.denied}
        onClick={events.add}
      >
        {EVENT_ADD}
      </Action>
    </>
  );
}
