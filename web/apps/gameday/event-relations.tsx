import { Link, useSearch } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DayBlock, Group, ListRow, RowList } from "../../../packages/ui/src";
import { nightWord } from "../../../src/core/game-clock";
import type { TeamEvent } from "../../../src/team/events";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { useRinkDay } from "../../session-clock";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { clock, dayLabel } from "../../team/format";
import { Button, ConfirmDialog, Notice } from "../../ui";
import { scopedSearch } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import { teamPaint, timeParts } from "../player/next/words";
import type { Fixture } from "./event-form";
import type { EventRow, ListedEvent, Saved } from "./event-model";
import sheets from "./event-sheets.css?url";
import type { Game } from "./ops";
import { ReplyGroups } from "./reply-tiles";

const against = ({ kind, opponent }: Pick<Fixture, "kind" | "opponent">) =>
  kind === "practice" ? "practice" : opponent || "the game";
const onDay = (game: Fixture) =>
  `${against(game)}, ${dayLabel(game.startsAt, Date.now() / 1000, game.timeZone)}`;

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
  const today = useRinkDay(game.timeZone, game.serverClock);
  const here: Fixture = { ...game, opponent: String(game.opponent ?? "") };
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
        title={`Move it to ${against(here)}?`}
        confirm="Move event"
        cancel="Keep link"
        paint="snow"
        busy={pending}
        onConfirm={() => void link(moving)}
        onClose={() => setMoving(undefined)}
      >
        <p>
          {moving.title} leaves {onDay(moving.game)}, and goes to {onDay(here)}.
        </p>
      </ConfirmDialog>
    );
  const day = calendarDay(game.startsAt, game.timeZone);
  return (
    <Task
      title="Add to game"
      paint={teamPaint(game.opponentColor)}
      fact={`${day === today ? nightWord(game.startsAt, game.timeZone) : dayLabel(game.startsAt, Date.now() / 1000, game.timeZone).slice(0, 3)} ${timeParts(game.startsAt, game.timeZone).time}`}
      className="rally-event-sheets"
      busy={pending}
      onClose={onClose}
    >
      <Styles href={sheets} />
      <div className="stack">
        <Button
          variant="primary"
          size="big"
          wide
          disabled={pending}
          onClick={onAdd}
        >
          New event
        </Button>
        {error && <Notice tone="error">{error}</Notice>}
        {failure ??
          (busy ? (
            <p role="status">Loading events…</p>
          ) : (
            choices.length > 0 && (
              <Group name="Link an event">
                <RowList
                  label="Link an event"
                  cells={{ lead: true, action: true }}
                >
                  {choices.map(({ event }) => (
                    <ListRow
                      key={event.id}
                      name={event.title}
                      lead={
                        <DayBlock
                          weekday={dayLabel(
                            event.startsAt,
                            Date.now() / 1000,
                            game.timeZone,
                          ).slice(0, 3)}
                          date={Number(
                            calendarDay(event.startsAt, game.timeZone).slice(8),
                          )}
                        />
                      }
                      meta={
                        <>
                          {[clock(event.startsAt, game.timeZone), event.place]
                            .filter(Boolean)
                            .join(", ")}
                          {event.game && (
                            <span className="rally-event-sheets__with">
                              With {onDay(event.game)}
                            </span>
                          )}
                        </>
                      }
                      action={
                        <Button
                          disabled={pending}
                          aria-label={`${event.game ? "Move" : "Link"} ${event.title} · ${dayLabel(event.startsAt, Date.now() / 1000, game.timeZone)} · ${event.place}`}
                          onClick={() =>
                            event.game ? setMoving(event) : void link(event)
                          }
                        >
                          {event.game ? "Move" : "Link"}
                        </Button>
                      }
                    />
                  ))}
                </RowList>
              </Group>
            )
          ))}
      </div>
    </Task>
  );
}

export function EventReplies({
  guild,
  event,
  players,
  listing,
  busy,
  failure,
  onClose,
}: ListProps & {
  guild: string;
  event: TeamEvent;
  players?: GamedayPlayer[];
  listing?: ListedEvent;
}) {
  const search = useSearch({ strict: false });
  const answers = listing?.answers;
  const team = event.teamId;
  return (
    <Task
      title="Replies"
      paint="snow"
      className="rally-event-sheets"
      fact={
        <Link
          className="rally-event-sheets__event"
          to="/apps/gameday/team/$view"
          params={{ view: "events" }}
          search={{ ...scopedSearch(search, guild, { team }), event: event.id }}
        >
          <span>{(listing ?? event).title}</span>
          <ExternalLink size={18} aria-hidden />
        </Link>
      }
      onClose={onClose}
    >
      <Styles href={sheets} />
      <div>
        {failure ??
          (busy && !answers ? (
            <p role="status">Loading replies…</p>
          ) : !answers ? (
            <Notice tone="warning">This event changed.</Notice>
          ) : (
            <>
              {!answers.length && <p>No replies yet</p>}
              <ReplyGroups
                guild={guild}
                team={team}
                answers={answers}
                players={players}
              />
            </>
          ))}
      </div>
    </Task>
  );
}
