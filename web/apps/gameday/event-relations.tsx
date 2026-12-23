import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Group, Plate } from "../../../packages/ui/src";
import type { TeamEvent } from "../../../src/team/events";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { dayLabel } from "../../team/format";
import { Button, ConfirmDialog, Notice } from "../../ui";
import { CalendarTime } from "../calendar/row";
import type { EventRow, ListedEvent, Saved } from "./event-model";
import { fixtureLabel } from "./event-sheet";
import sheets from "./event-sheets.css?url";
import { GameContext } from "./game-announcements";
import type { Game } from "./ops";

function EventContext({ event, zone }: { event: TeamEvent; zone: string }) {
  return (
    <span className="gd-event-context">
      <strong>{event.title}</strong>
      <small>
        {dayLabel(event.startsAt, zone)} ·{" "}
        <CalendarTime
          className="gd-context-clock"
          startsAt={event.startsAt}
          endsAt={event.endsAt}
          timeZone={zone}
        />
      </small>
      {event.place && <small>{event.place}</small>}
    </span>
  );
}

type ListProps = { busy: boolean; failure: ReactNode; onClose: () => void };

/** Only a move needs confirmation. The event and its current answers survive. */
export function AttachEvent({
  game,
  choices,
  busy,
  failure,
  onClose,
  onAdd,
  attach,
}: ListProps & {
  game: Game;
  choices: EventRow[];
  onAdd: () => void;
  attach: (event: TeamEvent) => Promise<Saved>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState<TeamEvent>();
  async function link(event: TeamEvent) {
    setPending(true);
    setError("");
    const result = await attach(event);
    setPending(false);
    if (result.kind === "conflict" || result.kind === "refused") {
      setMoving(undefined);
      setError(
        result.kind === "conflict"
          ? "The event changed. Check the link again."
          : result.message,
      );
    } else onClose();
  }
  if (moving?.game)
    return (
      <ConfirmDialog
        title={`Move it to ${game.opponent || "this game"}?`}
        confirm="Move event"
        cancel="Keep link"
        busy={pending}
        onConfirm={() => void link(moving)}
        onClose={() => setMoving(undefined)}
      >
        <EventContext event={moving} zone={game.timeZone} />
        <p>From {fixtureLabel(moving.game)}</p>
        <GameContext game={game} />
      </ConfirmDialog>
    );
  return (
    <Task
      title="Add to game"
      paint="snow"
      className="rally-event-sheets"
      busy={pending}
      onClose={onClose}
    >
      <Styles href={sheets} />
      <div className="stack">
        <GameContext game={game} />
        <Button variant="primary" disabled={pending} onClick={onAdd}>
          <Plus size={16} aria-hidden /> New event
        </Button>
        {error && <Notice tone="error">{error}</Notice>}
        {failure ??
          (busy ? (
            <p role="status">Loading events…</p>
          ) : (
            choices.length > 0 && (
              <div>
                <h3>Link an event</h3>
                <ul className="gd-event-options">
                  {choices.map(({ event }) => (
                    <li key={event.id}>
                      <span>
                        <EventContext event={event} zone={game.timeZone} />
                        {event.game && (
                          <small>Linked to {fixtureLabel(event.game)}</small>
                        )}
                      </span>
                      <Button
                        variant="quiet"
                        disabled={pending}
                        aria-label={`${event.game ? "Move" : "Link"} ${event.title} · ${dayLabel(event.startsAt, game.timeZone)} · ${event.place}`}
                        onClick={() =>
                          event.game ? setMoving(event) : void link(event)
                        }
                      >
                        {event.game ? "Move" : "Link"}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          ))}
      </div>
    </Task>
  );
}

/** The order in which replies are read everywhere. */
export const REPLY_GROUPS = [
  { answer: "in", name: "In" },
  { answer: "maybe", name: "Maybe" },
  { answer: "out", name: "Out" },
] as const;

export function EventReplies({
  event,
  zone,
  listing,
  busy,
  failure,
  onClose,
}: ListProps & {
  event: TeamEvent;
  zone: string;
  listing?: ListedEvent;
}) {
  const answers = listing?.answers;
  return (
    <Task
      title="Replies"
      paint="snow"
      className="rally-event-sheets"
      onClose={onClose}
    >
      <Styles href={sheets} />
      <div className="stack">
        <EventContext event={listing ?? event} zone={zone} />
        {failure ??
          (busy ? (
            <p role="status">Loading replies…</p>
          ) : !answers ? (
            <Notice tone="warning">This event changed.</Notice>
          ) : !answers.length ? (
            <p>No replies yet.</p>
          ) : (
            REPLY_GROUPS.map(({ answer, name }) => {
              const said = answers.filter((guest) => guest.answer === answer);
              return (
                said.length > 0 && (
                  <Group key={answer} name={name} fact={said.length}>
                    <ul className="rally-event-sheets__replies">
                      {said.map((guest) => (
                        <li key={guest.personId}>
                          <Plate number={guest.numeral} />
                          <span>{guest.name}</span>
                        </li>
                      ))}
                    </ul>
                  </Group>
                )
              );
            })
          ))}
      </div>
    </Task>
  );
}
