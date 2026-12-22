import { Link } from "@tanstack/react-router";
import {
  ArrowUpDown,
  CalendarClock,
  Compass,
  History,
  Inbox,
  Link2,
  Plus,
} from "lucide-react";
import {
  Action,
  Actions,
  Button,
  Climb,
  Clock,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { HOLLOW_CATALOG } from "../../../../src/hollows";
import { playerPaths } from "../../../routes";
import { useWorkspace } from "../../../workspace";
import type { SharpeningReservation, SharpeningSession } from "../api";
import { ACTION, inAction, iso } from "../next/parts";
import { useNeedsSignal } from "../next/signal";
import { timeParts } from "../next/words";
import {
  clock,
  dayNumber,
  playerSearch,
  weekday,
  weekdayLong,
} from "../shared";
import { suggestions } from "../skate-log";
import { hollowWords } from "./blade";
import { bookable, firstSlot, sessionName, useSkates } from "./context";
import { Laps } from "./laps";

function LogSkate() {
  const { log, open } = useSkates();
  if (log.status !== "ready") return null;
  return (
    <Action sign={<Plus aria-hidden />} onClick={() => open({ is: "skate" })}>
      Log a skate
    </Action>
  );
}
function OpenLog() {
  const { log, open } = useSkates();
  if (log.status !== "ready" || !log.log?.entries.length) return null;
  return (
    <Action sign={<History aria-hidden />} onClick={() => open({ is: "log" })}>
      Skate log
    </Action>
  );
}
function FindIce() {
  const { guild } = useWorkspace();
  return (
    <Link
      to={playerPaths.schedule}
      search={playerSearch(guild)}
      className={ACTION}
    >
      {inAction(<Compass aria-hidden />, "Find ice")}
    </Link>
  );
}
function RequestHollow() {
  const { data, go } = useSkates();
  if (!data.hollows.some(({ available }) => !available)) return null;
  return (
    <Action sign={<Inbox aria-hidden />} onClick={() => go({ is: "request" })}>
      Request hollow
    </Action>
  );
}

/** What the session comes before, or what it is called. */
function titled(session: SharpeningSession, zone: string) {
  if (session.game) return `, before ${sessionName(session, zone)}`;
  const name = sessionName(session, zone);
  return name === weekdayLong(session.startsAt, zone) ? "" : `, ${name}`;
}

/** The arrival I hold: its time on the clock, its slot and its hollow. */
function Ticket({ slot }: { slot: SharpeningReservation }) {
  const { zone } = useSkates();
  return (
    <div className="stride-skates__ticket">
      {slot.at === null ? (
        <p>
          <b>{weekdayLong(slot.startsAt, zone)}</b>
        </p>
      ) : (
        <Clock {...timeParts(slot.at, zone)} dateTime={iso(slot.at)} />
      )}
      <p>
        <b>Slot {slot.slot}</b>
        <span>
          {weekday(slot.at ?? slot.startsAt, zone)}{" "}
          {dayNumber(slot.at ?? slot.startsAt, zone)},{" "}
          {hollowWords(slot.hollow)}
        </span>
      </p>
    </div>
  );
}

function Booked({ slot }: { slot: SharpeningReservation }) {
  const { go, cancel, log, open } = useSkates();
  const changing = useNeedsSignal("Changing a slot needs a signal");
  const cancelling = useNeedsSignal("Cancelling needs a signal");
  const shut = !slot.canChange && !slot.canCancel;
  return (
    <div className="stride-skates__deck is-booked">
      <Laps />
      <Ticket slot={slot} />
      {slot.canChange && (
        <Button
          variant="primary"
          className={slot.canChange && slot.canCancel ? undefined : "is-alone"}
          blocked={changing}
          data-tour={
            slot.canCancel ? "player-reservation" : "player-change-only"
          }
          onClick={() => go({ is: "change", sessionId: slot.sessionId, slot })}
        >
          Change
        </Button>
      )}
      {slot.canCancel && (
        <Button
          className={slot.canChange && slot.canCancel ? undefined : "is-alone"}
          blocked={cancelling}
          data-tour={slot.canChange ? undefined : "player-cancel-only"}
          onClick={() => cancel(slot)}
        >
          Cancel slot
        </Button>
      )}
      {shut && (
        <p className="stride-skates__sum">
          <span>Changes closed</span>
        </p>
      )}
      {shut && log.status === "ready" && (
        <Button
          variant="primary"
          size="big"
          className="is-alone"
          onClick={() => open({ is: "skate" })}
        >
          Log a skate
        </Button>
      )}
      <Actions className="is-wide">
        {!shut && <LogSkate />}
        <OpenLog />
        <RequestHollow />
      </Actions>
    </div>
  );
}

export function HomeDeck() {
  const skates = useSkates();
  const { data, now, zone, booked, sessions, available, want, log } = skates;
  const { go, open } = skates;
  const { guild } = useWorkspace();
  if (!data.registered)
    return (
      <div className="stride-skates__deck is-home">
        <Laps />
        <Link
          to={playerPaths.profile}
          search={playerSearch(guild)}
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
        >
          Register
        </Link>
        <Actions>
          <LogSkate />
          <OpenLog />
          <RequestHollow />
          <FindIce />
        </Actions>
      </div>
    );
  const [slot] = booked;
  if (slot) return <Booked slot={slot} />;

  const opening = available.length
    ? sessions.find((session) => bookable(session, now))
    : undefined;
  const noPair = log.status === "ready" && !log.log?.pairs.length;
  if (opening) {
    const known = HOLLOW_CATALOG.some(({ id }) => id === want);
    const first = firstSlot(opening, skates);
    const cuts =
      log.log && skates.pairId
        ? suggestions(log.log, data, skates.pairId).cuts
        : [];
    return (
      <div className="stride-skates__deck is-home">
        <Laps />
        <Climb>
          {weekdayLong(opening.startsAt, zone)}
          {titled(opening, zone)}
        </Climb>
        <Button
          variant="primary"
          size="big"
          wide
          data-tour="player-reserve"
          onClick={() => go({ is: "reserve", sessionId: opening.id })}
        >
          {first ? `Reserve ${clock(first, zone)}` : "Reserve a slot"}
        </Button>
        <Actions>
          {sessions.length > 1 && (
            <Action
              sign={<CalendarClock aria-hidden />}
              onClick={() => go({ is: "reserve", sessionId: opening.id })}
            >
              Other times
            </Action>
          )}
          {known ? (
            <Action
              sign={<ArrowUpDown aria-hidden />}
              onClick={() =>
                go({ is: "change", sessionId: opening.id, slot: null })
              }
            >
              Hollow
            </Action>
          ) : (
            cuts.length > 0 && (
              <Action
                sign={<Link2 aria-hidden />}
                onClick={() => open({ is: "link" })}
              >
                Link sharpening
              </Action>
            )
          )}
          <LogSkate />
          <OpenLog />
        </Actions>
      </div>
    );
  }

  const later = sessions.find(
    ({ closed, opensAt }) => !closed && opensAt !== null && opensAt > now,
  );
  return (
    <div className="stride-skates__deck is-home">
      <Laps />
      {!noPair && (
        <Climb>
          {later?.opensAt
            ? `More slots ${weekday(later.opensAt, zone)} ${clock(later.opensAt, zone)}`
            : "No sessions open"}
        </Climb>
      )}
      {log.status === "ready" && (
        <Button
          variant="primary"
          size="big"
          wide
          onClick={() => open(noPair ? { is: "pair" } : { is: "skate" })}
        >
          {noPair ? "Add pair" : "Log a skate"}
        </Button>
      )}
      <Actions>
        {later && (
          <Action sign={<CalendarClock aria-hidden />} disabled>
            Reserve
          </Action>
        )}
        <RequestHollow />
        <OpenLog />
        <FindIce />
      </Actions>
    </div>
  );
}
