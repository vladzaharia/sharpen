import { Link } from "@tanstack/react-router";
import {
  Check,
  CircleQuestionMark,
  Disc3,
  Globe,
  Hourglass,
  Info,
  Layers,
  MapPin,
  Ticket,
  Users,
  X,
} from "lucide-react";
import type { ReactElement } from "react";
import { Actions, Choice, Facts, Foot, Poster } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { eventRinkGuide } from "../../../src/core/rink-guides";
import { RinkPlace } from "../../rinks/event";
import { playerPaths } from "../../routes";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import type { TeamEvent } from "../player/api";
import { GameDetailsLink } from "../player/game-link";
import { ACTION, DirectionsAction, inAction } from "../player/next/parts";
import { useNeedsSignal } from "../player/next/signal";
import { dayWord, timeParts } from "../player/next/words";
import { ANSWER_WORDS, playerSearch, useEventAnswerer } from "../player/shared";
import type { DayLook } from "./model";
import { eventCountsWords, hereTime, linkedGameWords } from "./words";

/** The hour where the reader is, while they are away from the club's zone. */
function hereFacts(startsAt: number, zone: string) {
  const { timeZone: reader } = Intl.DateTimeFormat().resolvedOptions();
  const text = hereTime(startsAt, zone, reader);
  return text ? [{ icon: Globe, text }] : [];
}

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
  sign: <Ticket aria-hidden />,
  paint: now >= event.endsAt || event.myAnswer === "out" ? "steel" : "snow",
  off: event.cancelled ? "Cancelled" : undefined,
  states:
    event.cancelled || now >= event.endsAt
      ? []
      : event.myAnswer
        ? [{ sign: SAID[event.myAnswer], text: ANSWER_WORDS[event.myAnswer] }]
        : event.canAnswer
          ? [{ sign: <CircleQuestionMark aria-hidden />, text: "In or out?" }]
          : [],
  place: event.place || undefined,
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
  const { close } = usePageDetail("replyEvent");
  const { value, counts, busy, answer } = useEventAnswerer(event, close);
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const zone = event.timeZone ?? timeZone;
  const day = dayWord(event.startsAt, now, zone);
  const canReply = event.canAnswer && !event.cancelled && now < event.endsAt;
  const who = eventCountsWords(counts);
  const game = event.game?.id === event.gameId ? event.game : null;
  return (
    <>
      {event.cancelled ? (
        <Poster lede={day} lines={["Cancelled"]} cap={0.15} />
      ) : (
        <Poster
          lede={
            now >= event.endsAt
              ? "Ended"
              : value
                ? { in: "You’re in", maybe: "Maybe", out: "You’re out" }[value]
                : canReply
                  ? "In or out?"
                  : undefined
          }
          lines={[day]}
        />
      )}
      <Facts
        items={[
          ...(event.place ? [eventPlace(event.place)] : []),
          ...(who ? [{ icon: Users, text: who }] : []),
          ...hereFacts(event.startsAt, zone),
        ]}
      />
      {event.note && <p className="calendar-schedule__note">{event.note}</p>}
      <Foot className="calendar-schedule__foot">
        {canReply && (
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
        )}
        <Actions>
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
        </Actions>
      </Foot>
    </>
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
  word: "Slot",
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
    <>
      <Poster
        lede={dayWord(slot.startsAt, now, timeZone)}
        lines={[timeParts(slot.startsAt, timeZone).time]}
        cap={0.2}
      />
      <Facts
        items={[
          { icon: Layers, text: slot.hollow },
          { icon: Ticket, text: `Slot ${slot.slot}` },
          ...(slot.description ? [{ icon: Info, text: slot.description }] : []),
          ...hereFacts(slot.startsAt, timeZone),
        ]}
      />
      <Foot className="calendar-schedule__foot">
        <Link
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          to={playerPaths.sharpening}
          search={playerSearch(guild)}
        >
          Details
        </Link>
      </Foot>
    </>
  );
}
