import {
  CalendarClock,
  CalendarRange,
  ClipboardPen,
  DoorOpen,
  House,
  MapPin,
  Plane,
  Shirt,
  Star,
  Swords,
  Timer,
  TrafficCone,
} from "lucide-react";
import { Clock, Crest, Facts, WasNow } from "../../../packages/ui/src";
import { jerseyName, lockerRoomName } from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import {
  gameSheet,
  publicRinkPath,
  rinkGuideFor,
} from "../../../src/core/rink-guides";
import { appHref } from "../../client";
import { calledOffKey, clock, dayLabel, stamp } from "../../team/format";
import { ENDED } from "../../team/result-form";
import {
  CALLED_OFF,
  crestOf,
  type OpenGame,
  opponentOf,
  scoreOf,
  started,
} from "./games-list";

export const sides = (data: OpenGame) => ({
  us: {
    ...crestOf(data.team ?? undefined, data.team?.name ?? "Team"),
    colour: data.colours?.team,
  },
  them: {
    name: opponentOf(data),
    colour: data.colours?.opponent,
    logoUrl: data.opponentTeam?.logo_emoji_id
      ? `/team-logos/${data.opponentTeam.logo_emoji_id}.png`
      : data.opponentLogo,
  },
});

function Lead({ data, now }: { data: OpenGame; now: number }) {
  const { us, them } = sides(data);
  const off = calledOffKey(data.status);
  const score = off ? null : scoreOf(data);
  if (score)
    return (
      <p className="office-game__score">
        <span className="sr-only">
          {us.name} {score.ours}, {them.name} {score.theirs}
        </span>
        <span aria-hidden>
          {score.ours}–{score.theirs}
        </span>
      </p>
    );
  const time = clock(data.starts_at, data.timeZone);
  const was =
    data.status === "scheduled" && data.previous_starts_at !== null
      ? clock(data.previous_starts_at, data.timeZone)
      : null;
  if (was && was !== time)
    return (
      <p className="office-game__moved">
        <WasNow was={was} now={time} />
      </p>
    );
  const [digits = time, suffix] = time.split(/\s/);
  return (
    <div className="office-game__clock" data-off={off ?? undefined}>
      <Clock
        time={digits}
        suffix={suffix as "AM" | "PM" | undefined}
        dateTime={gameDateTime(data.starts_at, data.timeZone).toString({
          timeZoneName: "never",
        })}
        label={time}
      />
      {off ? (
        <small>{CALLED_OFF[off]}</small>
      ) : started(data.starts_at, now) && now <= data.ends_at ? (
        <small>On the ice</small>
      ) : null}
    </div>
  );
}

/** Both crests with the time or the score between them. */
export function GameScore({ data, now }: { data: OpenGame; now: number }) {
  const { us, them } = sides(data);
  return (
    <div className="office-game__face">
      <Crest team={us} size={60} />
      <Lead data={data} now={now} />
      {data.kind === "practice" ? (
        <TrafficCone aria-hidden className="office-game__cone" />
      ) : (
        <Crest team={them} size={60} />
      )}
    </div>
  );
}

/** Both crests with the time or the score, and what a person needs to know to be there. */
export function GameFace({
  data,
  now = Math.floor(Date.now() / 1000),
}: {
  data: OpenGame;
  now?: number;
}) {
  const practice = data.kind === "practice";
  const off = calledOffKey(data.status);
  const score = off ? null : scoreOf(data);
  const rink = data.rink.trim();
  const guide = rinkGuideFor(data.rink);
  const room = lockerRoomName(data.locker_room);
  const was =
    data.status === "scheduled" && !score ? data.previous_starts_at : null;
  const mvp = !off && !practice && data.resultInfo.mvp;
  return (
    <div className="office-game__top" data-tour="office-game-facts">
      <GameScore data={data} now={now} />
      <Facts
        items={[
          ...(was !== null &&
          dayLabel(was, now, data.timeZone) !==
            dayLabel(data.starts_at, now, data.timeZone)
            ? [
                {
                  icon: CalendarClock,
                  text: `Moved from ${stamp(was, now, data.timeZone)}`,
                  tone: "warning" as const,
                },
              ]
            : []),
          ...(rink
            ? [
                {
                  icon: MapPin,
                  text: rink,
                  href:
                    guide &&
                    appHref(
                      publicRinkPath(guide.id, gameSheet(guide, data.rink)),
                    ),
                },
              ]
            : []),
          ...(room ? [{ icon: DoorOpen, text: room }] : []),
          ...(data.jersey
            ? [{ icon: Shirt, text: jerseyName(data.jersey) }]
            : []),
          ...(data.home == null || practice
            ? []
            : [
                data.home
                  ? { icon: House, text: "Home" }
                  : { icon: Plane, text: "Away" },
              ]),
        ]}
      />
      <Facts
        items={[
          ...(data.kind === "scrimmage" || data.kind === "playoff"
            ? [
                {
                  icon: Swords,
                  text: data.kind === "playoff" ? "Playoff" : "Scrimmage",
                },
              ]
            : []),
          ...(data.season ? [{ icon: CalendarRange, text: data.season }] : []),
          ...(score && data.decided_in
            ? [
                {
                  icon: Timer,
                  text:
                    ENDED.find(([value]) => value === data.decided_in)?.[1] ??
                    data.decided_in,
                },
              ]
            : []),
          ...(mvp ? [{ icon: Star, text: `MVP ${mvp}` }] : []),
          ...(score && data.resultInfo.score?.unofficial
            ? [{ icon: ClipboardPen, text: "Unofficial" }]
            : []),
        ]}
      />
    </div>
  );
}
