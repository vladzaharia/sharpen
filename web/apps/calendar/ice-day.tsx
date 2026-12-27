import {
  ArrowUpRight,
  CalendarX,
  Check,
  Info,
  MapPin,
  Shirt,
  Ticket,
  Users,
} from "lucide-react";
import { useContext } from "react";
import {
  Action,
  Button,
  Choice,
  Climb,
  Failure,
} from "../../../packages/ui/src";
import { colors } from "../../../packages/ui/src/tokens";
import {
  DIDNT_GO,
  FULL,
  goingWord,
  I_WENT,
  IM_GOING,
  IN_GOAL_THEN,
} from "../../../src/copy";
import { eventVenue, RinkPlace } from "../../rinks/event";
import type { ServerClock } from "../../server-clock";
import { DetailsPlace } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { usePageDetail } from "../../use-page-search";
import type { IceSession } from "../player/api";
import { DirectionsAction } from "../player/next/parts";
import { useNeedsSignal } from "../player/next/signal";
import { dayWord } from "../player/next/words";
import { clock } from "../player/shared";
import { clockFrom, oneZone } from "./dates";
import { IceBeside } from "./ice-beside";
import beside from "./ice-beside.css?url";
import { iceExpired, saysWent, useIceChoice, useIceOnline } from "./ice-choice";
import {
  iceClock,
  iceCount,
  iceLabels,
  icePlace,
  iceRole,
  iceVenue,
} from "./ice-listings";
import { type SkateTrip, useSkateTrip } from "./ice-search";
import type { DayLook } from "./model";
import { Opened } from "./opened";
import { IceGuide } from "./row";
import { GoalNet, Stick } from "./signs";
import { underway } from "./waits";

export const signOf = ({ kind }: IceSession, size: number) =>
  kind === "drop-in" ? <GoalNet size={size} /> : <Stick size={size} />;

/** Open ice, cooler than the snow of a drop-in. */
const ICE = { team: colors.frost };

/** What is left for one role, of words such as "Skaters full · 1 goalie spot left". A drop-in
 * that says nothing of the role has nothing to say to it. */
function spotsFor(spots: string | null, role: "skater" | "goalie") {
  const parts = spots?.split(" · ") ?? [];
  const own = parts.find((part) => part.toLowerCase().includes(role));
  if (own) return own.endsWith(" full") ? FULL : own;
  return parts.find((part) => !/skater|goalie/i.test(part));
}

/** Public ice as one line of the calendar. */
export function iceLook(
  session: IceSession,
  now: number,
  timeZone: string,
  /** What the reader plays, where the page knows it. */
  reader?: "skater" | "goalie" | null,
): DayLook {
  const { startsAt, endsAt, mine, as, kind, spots } = session;
  const left = spotsFor(spots, reader ?? session.defaultAs);
  const { title, restriction } = iceLabels(session);
  const over = now >= endsAt;
  return {
    name: title,
    sign: signOf(session, 32),
    paint: over ? "steel" : kind === "drop-in" ? "snow" : ICE,
    states: [
      // The bright edge says that it runs: what I did has the room.
      ...(!mine && iceExpired(session, now) === "In progress"
        ? [underway()]
        : []),
      ...(mine
        ? [
            {
              sign: <Check aria-hidden />,
              text: as
                ? `${goingWord(now >= startsAt)}, ${iceRole(as).toLowerCase()}`
                : goingWord(now >= startsAt),
            },
          ]
        : left && now < startsAt
          ? [{ sign: <Ticket aria-hidden />, text: left }]
          : []),
      ...(restriction
        ? [{ sign: <Info aria-hidden />, text: restriction }]
        : []),
    ],
    place: icePlace(session),
    end: over ? undefined : (left ?? ""),
    word: iceClock(session, timeZone).visitor || undefined,
  };
}

/** Public ice, opened: whether I go, as what, and what the rink says. */
export function IceDay({
  session,
  now,
  timeZone,
  serverClock,
  found,
}: {
  session: IceSession;
  now: number;
  timeZone: string;
  serverClock?: ServerClock;
  /** Find ice knows the way there and back, and stays open after an answer. */
  found?: { trip: SkateTrip; onDone(): void };
}) {
  const { close } = usePageDetail("iceTime");
  const offline = !useIceOnline();
  const noSignal = useNeedsSignal("Your pick needs a signal");
  const guide = useContext(IceGuide);
  const expired = iceExpired(session, now);
  const went = saysWent(session, now);
  const { choices, current, pending, error, available, save } = useIceChoice(
    session,
    {
      expired,
      went,
      offline,
      timeZone,
      serverClock,
      // An answer stays on the open plan. A pick taken back leaves the list.
      onDone: found?.onDone ?? ((choice) => choice === "remove" && close()),
    },
  );
  const { kind, source, startsAt, mine, spots, gear } = session;
  const venue = iceVenue(session);
  const { visitor } = iceClock(session, timeZone);
  const { title, kind: about, restriction } = iceLabels(session);
  const day = dayWord(startsAt, now, timeZone);
  const planned = useSkateTrip(session);
  const trip = found?.trip ?? planned;
  const word = goingWord(!!expired);
  const role = session.as ? `, ${iceRole(session.as).toLowerCase()}` : "";
  const going = mine && `, ${word.toLowerCase()}`;
  const place = icePlace(session);
  const roles = choices.flatMap((choice) =>
    choice === "going" ? [] : [choice],
  );
  // The usual role's times stand above; the other's are read before it is picked.
  const other =
    !expired && !mine && kind === "drop-in" && roles.every(available)
      ? trip?.other
      : undefined;
  return (
    <Opened
      lede={
        !going
          ? (expired ?? day)
          : !expired
            ? `${day}${going}${role}`
            : expired === "Ended"
              ? `${word}${role}`
              : `${expired}${going}`
      }
      lines={[expired ? day : clock(startsAt, timeZone)]}
      width={expired ? 1 : 0.6}
      cap={found && !expired ? 0.125 : undefined}
      aside={
        expired ? undefined : (
          <>
            Until {clockFrom(startsAt, session.endsAt, timeZone)}
            {trip && (
              <>
                <br />
                Leave {clockFrom(startsAt, trip.leave, timeZone)}
              </>
            )}
            {trip?.back && (
              <>
                <br />
                Home {clockFrom(startsAt, trip.back, timeZone)}
              </>
            )}
          </>
        )
      }
      place={[
        {
          icon: MapPin,
          text: eventVenue(venue) ? (
            <span className="calendar-schedule__place">
              <RinkPlace {...venue}>{place}</RinkPlace>
            </span>
          ) : (
            place
          ),
        },
      ]}
      who={
        session.goingCount > 0
          ? [
              {
                icon: Users,
                text: `${iceCount(session).replaceAll(" · ", ", ")}${expired ? ` ${word.toLowerCase()}` : ""}`,
              },
            ]
          : []
      }
      facts={[
        ...[about, restriction]
          .filter(Boolean)
          .map((text) => ({ icon: Info, text })),
        ...(gear ? [{ icon: Shirt, text: gear }] : []),
        ...(visitor ? [{ icon: Info, text: oneZone(visitor) }] : []),
      ]}
      mine={
        !mine &&
        !expired &&
        !session.canGo &&
        spots && <Climb>{spots.replaceAll(" · ", ", ")}</Climb>
      }
      answer={
        <>
          {error && (
            <Failure
              error={error.message}
              retry={() => void save(error.choice)}
            />
          )}
          {(!expired || went) && (
            <div
              className="calendar-ice-beside__answer"
              data-went={went || undefined}
              data-tour={guide ? "player-ice-going" : undefined}
            >
              {kind === "drop-in" && roles.some(available) ? (
                <Choice<"skater" | "goalie">
                  answer
                  label={`${goingWord(went)} to ${title}, ${day}`}
                  options={roles.map((role) => ({
                    value: role,
                    label: !went
                      ? iceRole(role)
                      : role === "goalie"
                        ? IN_GOAL_THEN
                        : I_WENT,
                    disabled: !available(role),
                  }))}
                  value={current === "going" ? null : current}
                  pending={
                    pending === "skater" || pending === "goalie"
                      ? pending
                      : null
                  }
                  blocked={noSignal}
                  onChange={(role) => void save(role)}
                />
              ) : (
                !mine && (
                  <Button
                    variant="primary"
                    size="big"
                    wide
                    blocked={noSignal}
                    disabled={!available("going") || !!pending}
                    onClick={() => void save("going")}
                  >
                    {went ? I_WENT : IM_GOING}
                  </Button>
                )
              )}
              {other && (
                <p className="calendar-ice-beside__other">
                  {iceRole(other.role)} leaves{" "}
                  {clockFrom(startsAt, other.leave, timeZone)}, home{" "}
                  {clockFrom(startsAt, other.back, timeZone)}
                </p>
              )}
            </div>
          )}
        </>
      }
      actions={
        <>
          {mine && (!expired || went) && (
            <Action
              sign={<CalendarX aria-hidden />}
              disabled={!!pending || offline}
              onClick={() => void save("remove")}
            >
              {went ? DIDNT_GO : "Remove pick"}
            </Action>
          )}
          <DirectionsAction rink={venue.rink} />
          {source && (
            <Action
              sign={<ArrowUpRight aria-hidden />}
              href={source.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Rink site · ${venue.rink}`}
            >
              Rink site
            </Action>
          )}
          <DetailsPlace />
        </>
      }
    >
      <Styles href={beside} />
      <IceBeside
        session={session}
        now={now}
        timeZone={timeZone}
        trip={trip}
        over={expired ?? undefined}
        offline={offline}
      />
    </Opened>
  );
}
