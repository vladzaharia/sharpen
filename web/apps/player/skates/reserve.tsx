import { ArrowUpDown, IceSkate } from "lucide-react";
import { useState } from "react";
import { Button, Crest } from "../../../../packages/ui/src";
import { HOLLOW_CATALOG } from "../../../../src/hollows";
import type { SharpeningSession } from "../api";
import { usePlayerIdentity } from "../app";
import { useNeedsSignal } from "../next/signal";
import { timeParts } from "../next/words";
import { clock, plural, weekday } from "../shared";
import { hollowWords } from "./blade";
import {
  bookable,
  type Ended,
  firstSlot,
  sessionName,
  useSkates,
} from "./context";
import { Elsewhere, OnSkatesNow, Refused } from "./deck-parts";
import { Day, Sign } from "./marks";
import { useReserve } from "./use-reserve";

/** Why a session cannot be had, or how much of it is left. */
export function sessionStatus(session: Ended, now: number, zone: string) {
  if (session.ended) return session.ended;
  if (session.mine) return "Reserved";
  if (session.closed) return "Closed";
  if (session.full) return "Full";
  if (session.opensAt !== null && session.opensAt > now)
    return `Opens ${weekday(session.opensAt, zone)} ${clock(session.opensAt, zone)}`;
  return `${plural(session.free, "slot")} left`;
}

export function SessionMark({ session }: { session: SharpeningSession }) {
  const { game } = session;
  return (
    <Sign>
      {game ? (
        <Crest
          team={{
            name: game.opponent ?? game.teamName,
            logoUrl: game.opponent ? game.opponentLogo : game.teamLogo,
            colour: game.opponent ? game.opponentColor : game.teamColor,
          }}
          size={32}
          decorative
        />
      ) : (
        <IceSkate aria-hidden />
      )}
    </Sign>
  );
}

export function ReserveDeck({ sessionId }: { sessionId: string }) {
  const skates = useSkates();
  const { data, now, zone, onSkates, told, want, go, refusal, setRefusal } =
    skates;
  const [picked, setPicked] = useState(sessionId);
  const several = (usePlayerIdentity().data?.teams.length ?? 0) > 1;
  const noSignal = useNeedsSignal("Reserving needs a signal");
  const { reserve, busy } = useReserve();
  const all = [...data.sessions].sort((a, b) => a.startsAt - b.startsAt);
  const free = (session: SharpeningSession) =>
    !session.mine && bookable(session, now);
  const chosen = all.find((s) => s.id === picked && free(s));
  const current = onSkates ?? told;
  const name = (id: string | null) =>
    hollowWords(HOLLOW_CATALOG.find((hollow) => hollow.id === id)?.label ?? "");
  const offered = skates.available.some(({ id }) => id === want);
  const at = chosen && firstSlot(chosen, { onSkates: current || null, want });
  return (
    <form
      className={`stride-skates__deck is-reserve${refusal && !chosen ? " is-shut" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen)
          void reserve(
            { ...chosen, name: sessionName(chosen, zone) },
            want,
            false,
          );
      }}
    >
      <h2 className="sr-only">Reserve a slot</h2>
      <ul className="stride-skates__when is-wide" aria-label="Session">
        {all.map((session) => {
          const open = free(session);
          const first = open
            ? firstSlot(session, { onSkates: current || null, want })
            : null;
          const parts = first === null ? null : timeParts(first, zone);
          return (
            // The row that holds the time, not the list: at large text the list is taller
            // than a phone, and a card has nowhere to stand beside it.
            <li
              key={session.id}
              data-tour={session === chosen ? "player-slot-time" : undefined}
            >
              <button
                type="button"
                aria-pressed={session === chosen}
                disabled={!open}
                onClick={() => {
                  setPicked(session.id);
                  setRefusal(null);
                }}
              >
                <Day at={session.startsAt} zone={zone} />
                <SessionMark session={session} />
                <div>
                  <b>{sessionName(session, zone)}</b>
                  <small
                    className={
                      !open && refusal?.session === session.id
                        ? "is-refused"
                        : undefined
                    }
                  >
                    {several &&
                      session.game?.opponent &&
                      `${session.game.teamName}, `}
                    {open &&
                      !parts &&
                      `From ${clock(session.startsAt, zone)}, `}
                    {sessionStatus(session, now, zone)}
                  </small>
                  <Elsewhere at={session.startsAt} zone={zone} />
                </div>
                {parts && (
                  <em>
                    {parts.time}
                    <small>{parts.suffix}</small>
                  </em>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <OnSkatesNow />
      <p className="stride-skates__sum is-wide" data-tour="player-slot-hollow">
        <span>
          <IceSkate aria-hidden />
          {offered
            ? `${name(want)}${current && current !== want ? `, was ${name(current)}` : ""}`
            : "No hollow chosen"}
        </span>
        <Button
          variant="quiet"
          onClick={() =>
            go({
              is: "change",
              sessionId: picked,
              slot: null,
              from: "reserve",
            })
          }
        >
          <ArrowUpDown aria-hidden />
          {offered ? "Change hollow" : "Choose hollow"}
        </Button>
      </p>
      <Refused refusal={refusal} />
      <Button
        type="submit"
        variant="primary"
        size="big"
        wide
        blocked={noSignal}
        disabled={busy || !chosen || !current || !offered}
      >
        {at ? `Reserve ${clock(at, zone)}` : "Reserve"}
      </Button>
      <Button wide disabled={busy} onClick={() => go({ is: "home" })}>
        Go back
      </Button>
    </form>
  );
}
