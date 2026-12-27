import { Link } from "@tanstack/react-router";
import { ChevronRight, Megaphone } from "lucide-react";
import {
  Action,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import { EVENT_ADD, EVENT_TO_SEND } from "../../../../src/copy";
import { Sign } from "../../../shell/sign";
import { Button } from "../../../ui";
import { type AnnouncementChange, waitingForGame } from "../announcement-queue";
import { useRallyQueues } from "../queues";
import { TeamEventLink, TeamEventRow } from "../team-event-row";
import { useDay, useNight } from "./context";
import { EventNotes, momentWords, type TeamEvents } from "./event-row";
import { useGameLink } from "./parts";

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
  const at = (seconds: number) => momentWords(seconds, now, zone);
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
      <Plate name={named[0]?.name} number={named[0]?.number} />
    ) : (
      <Megaphone aria-hidden />
    );
  };
  return (
    <Group>
      <RowList label="Announcements and team events" cells={EDITED}>
        {/* The newest here; the rest are behind "All announcements". */}
        {(game.announcements ?? []).slice(0, 1).map((note) => (
          <ListRow
            key={note.id}
            item={note.id}
            lead={author(note.by)}
            name={note.text}
            meta={[note.by, at(note.updatedAt)].filter(Boolean).join(", ")}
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
              item={opId}
              lead={<Megaphone aria-hidden />}
              name={"text" in change ? change.text : "Remove announcement"}
              meta={EVENT_TO_SEND}
            />
          );
        })}
        {events.rows.map((row) => (
          <TeamEventRow
            key={row.event.id}
            row={row}
            zone={zone}
            open={<TeamEventLink guild={game.guildId} event={row.event} />}
          />
        ))}
        <ListRow
          lead={<Megaphone aria-hidden />}
          name="All announcements"
          open={<Link {...open("game")} />}
          action={<ChevronRight size={18} aria-hidden />}
        />
      </RowList>
      <EventNotes events={events} />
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
        sign={<Sign of="event" />}
        aria-haspopup="dialog"
        disabled={events.denied}
        onClick={events.add}
      >
        {EVENT_ADD}
      </Action>
    </>
  );
}
