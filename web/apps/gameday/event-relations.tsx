import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { TeamEvent } from "../../../src/team/events";
import { dayLabel } from "../../team/format";
import { Button, ConfirmDialog, Notice, Sheet } from "../../ui";
import { CalendarTime } from "../calendar/row";
import { PageSheet } from "../page-actions";
import type { EventRow, ListedEvent, Saved } from "./event-model";
import { fixtureLabel } from "./event-sheet";
import { GameContext } from "./game-announcements";
import type { Game } from "./ops";
import { PlayerRow } from "./parts";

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
        title="Move event to this game?"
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
    <Sheet title="Add to game" busy={pending} onClose={onClose}>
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
                        aria-label={`Link ${event.title} · ${dayLabel(event.startsAt, game.timeZone)} · ${event.place}`}
                        onClick={() =>
                          event.game ? setMoving(event) : void link(event)
                        }
                      >
                        Link
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          ))}
      </div>
    </Sheet>
  );
}

const answerLabels = { in: "In", maybe: "Maybe", out: "Out" };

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
    <PageSheet title="Event replies" onClose={onClose}>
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
            <>
              {listing?.counts && (
                <strong>
                  {listing.counts.in} in · {listing.counts.maybe} maybe ·{" "}
                  {listing.counts.out} out
                </strong>
              )}
              <ul className="player-rows">
                {answers.map((answer) => (
                  <PlayerRow
                    key={answer.personId}
                    name={answer.name}
                    number={answer.numeral}
                    trailing={answerLabels[answer.answer]}
                  />
                ))}
              </ul>
            </>
          ))}
      </div>
    </PageSheet>
  );
}
