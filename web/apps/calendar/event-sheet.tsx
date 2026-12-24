import { Link } from "@tanstack/react-router";
import {
  Check,
  Disc3,
  Hourglass,
  Info,
  Layers,
  MapPin,
  PartyPopper,
  Ticket,
  Users,
  X,
} from "lucide-react";
import type { ReactElement } from "react";
import { Choice } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { eventRinkGuide } from "../../../src/core/rink-guides";
import { RinkPlace } from "../../rinks/event";
import { shortRink } from "../../rinks/short";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";
import type { TeamEvent } from "../player/api";
import { GameDetailsLink } from "../player/game-link";
import { ACTION, DirectionsAction, inAction } from "../player/next/parts";
import { useNeedsSignal } from "../player/next/signal";
import { dayWord } from "../player/next/words";
import {
  ANSWER_WORDS,
  clock,
  clubSearch,
  useEventAnswerer,
} from "../player/shared";
import { untilWords } from "./dates";
import { hereFact } from "./here";
import type { DayLook } from "./model";
import { Opened } from "./opened";
import { asking, isUnderway, underway } from "./waits";
import { dayAnd, eventCountsWords, linkedGameWords } from "./words";

type Answer = "in" | "maybe" | "out";
const SAID: Record<Answer, ReactElement> = {
  in: <Check aria-hidden />,
  maybe: <Hourglass aria-hidden />,
  out: <X aria-hidden />,
};

type Shown = Pick<
  TeamEvent,
  "title" | "startsAt" | "endsAt" | "place" | "cancelled" | "teamName"
>;

/** Something of a team that is no game: its line. */
export const eventLook = (
  event: Shown & { myAnswer?: Answer | null; canAnswer?: boolean },
  now: number,
): DayLook => ({
  name: event.title,
  sign: <PartyPopper aria-hidden />,
  paint: now >= event.endsAt || event.myAnswer === "out" ? "steel" : "snow",
  off: event.cancelled ? "Cancelled" : undefined,
  states:
    event.cancelled || now >= event.endsAt
      ? []
      : [
          ...(isUnderway(event, now) ? [underway()] : []),
          ...(event.myAnswer
            ? [
                {
                  sign: SAID[event.myAnswer],
                  text: ANSWER_WORDS[event.myAnswer],
                },
              ]
            : event.canAnswer && !isUnderway(event, now)
              ? [asking()]
              : []),
        ],
  place: event.place
    ? shortRink(eventRinkGuide(event.place), event.place)
    : undefined,
  end: event.cancelled ? undefined : event.teamName,
  word: event.teamName,
});

export const eventPlace = (place: string) => ({
  icon: MapPin,
  text: eventRinkGuide(place) ? (
    <span className="calendar-schedule__place">
      <RinkPlace rink={place}>{place}</RinkPlace>
    </span>
  ) : (
    place
  ),
});

/** An event of my team, opened, with my answer. */
export function EventDay({
  event,
  now,
  timeZone,
}: {
  event: TeamEvent;
  now: number;
  timeZone: string;
}) {
  const { value, counts, busy, answer } = useEventAnswerer(event);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const zone = event.timeZone ?? timeZone;
  const day = dayWord(event.startsAt, now, zone);
  const canReply = event.canAnswer && !event.cancelled && now < event.endsAt;
  const who = eventCountsWords(counts);
  const game = event.game?.id === event.gameId ? event.game : null;
  const ended = now >= event.endsAt;
  const said = value
    ? { in: "You’re in", maybe: "Maybe", out: "You’re out" }[value]
    : canReply
      ? "In or out?"
      : null;
  return (
    <Opened
      {...(event.cancelled
        ? { lede: day, lines: ["Cancelled"], cap: 0.15, width: 1 }
        : {
            lede: dayAnd(day, ended ? "Ended" : said),
            lines: [clock(event.startsAt, zone)],
            aside: untilWords(event.startsAt, event.endsAt, zone),
          })}
      place={event.place ? [eventPlace(event.place)] : []}
      who={who ? [{ icon: Users, text: who }] : []}
      facts={event.cancelled ? [] : hereFact(event.startsAt, zone)}
      mine={
        event.note && <p className="calendar-schedule__note">{event.note}</p>
      }
      answer={
        canReply && (
          <Choice
            answer
            label={`Your answer for ${event.title}`}
            options={(["in", "maybe", "out"] as const).map((status) => ({
              value: status,
              label: ANSWER_WORDS[status],
            }))}
            value={value}
            pending={busy ? value : null}
            blocked={noSignal}
            onChange={(status) => void answer(status)}
          />
        )
      }
      actions={
        <>
          {game && (
            <GameDetailsLink
              origin="schedule"
              gameId={game.id}
              className={`${ACTION} calendar-related`}
            >
              {inAction(<Disc3 aria-hidden />, linkedGameWords(event, game))}
            </GameDetailsLink>
          )}
          <DirectionsAction rink={event.place || undefined} />
        </>
      }
    />
  );
}

type Slot = {
  startsAt: number;
  slot: number;
  hollow: string;
  description?: string;
};

export const sharpeningLook = (slot: Slot, now: number): DayLook => ({
  name: "Sharpening",
  sign: <Layers aria-hidden />,
  paint: slot.startsAt < now ? "steel" : "accent",
  states: [{ sign: <Check aria-hidden />, text: `Slot ${slot.slot}` }],
  place: slot.hollow,
  end: "",
});

/** My place in a sharpening session. */
export function SharpeningDay({
  slot,
  now,
  timeZone,
}: {
  slot: Slot;
  now: number;
  timeZone: string;
}) {
  const { guild } = useWorkspace();
  return (
    <Opened
      lede={dayWord(slot.startsAt, now, timeZone)}
      lines={[clock(slot.startsAt, timeZone)]}
      place={[{ icon: Layers, text: slot.hollow }]}
      facts={[
        { icon: Ticket, text: `Slot ${slot.slot}` },
        ...(slot.description ? [{ icon: Info, text: slot.description }] : []),
        ...hereFact(slot.startsAt, timeZone),
      ]}
      answer={
        <Link
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          to={playerPaths.sharpening}
          search={clubSearch(guild)}
        >
          Details
        </Link>
      }
    />
  );
}
