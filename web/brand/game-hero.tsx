import { Clock3, DoorOpen, type LucideIcon, MapPin, Shirt } from "lucide-react";
import type { ReactNode } from "react";
import { lockerRoomName, OPPONENT_FALLBACK } from "../../src/copy";
import { type GameState, type GameTime, gameTime } from "./clock";
import { Crest, type CrestTeam } from "./crest";
import { type Fact, FactsRow } from "./facts-row";
import { useChangeMotion } from "./motion";
import { SegmentScore, SegmentTime } from "./segment";

type MatchupProps = {
  left: CrestTeam;
  /** Practices have a team and a clock, without an opponent. */
  right: CrestTeam | null;
  rink?: string | null;
  lockerRoom?: string | null;
  jersey?: string | null;
  /** Administrative records retain the original room and jersey after play. */
  keepGear?: boolean;
  facts?: readonly Fact[];
  under?: ReactNode;
  heading?: "h1" | "h2";
  headingId?: string;
  /** A caller may highlight this game’s clock when it is the selected game. */
  tour?: string;
  compact?: boolean;
};

export type GameHeroProps = MatchupProps &
  (
    | Omit<GameTime, "practice">
    | { top: { icon?: LucideIcon; text: string }; children: ReactNode }
  );

/** Keep the home club on the left, including its score. Without a recorded
 * side the reader's club comes first and the venue stays unqualified. */
export function gameMatchup({
  team,
  opponent,
  home,
  status,
  result,
}: {
  team: CrestTeam;
  opponent: CrestTeam | null;
  home?: boolean | null;
  status?: string;
  result?: {
    goalsFor: number | null;
    goalsAgainst: number | null;
    decidedIn?: string | null;
    unofficial?: boolean;
    forfeit?: boolean;
  } | null;
}) {
  const away = opponent && home === false;
  const side =
    !opponent || home == null
      ? undefined
      : home
        ? ("home" as const)
        : ("away" as const);
  const score =
    result && opponent
      ? {
          left: away ? result.goalsAgainst : result.goalsFor,
          right: away ? result.goalsFor : result.goalsAgainst,
          decidedIn: result.decidedIn,
          unofficial: result.unofficial,
        }
      : null;
  const state: GameState =
    status === "cancelled" || status === "postponed"
      ? status
      : status === "forfeit" || result?.forfeit
        ? "forfeit"
        : status === "final" || (score?.left != null && score.right != null)
          ? "final"
          : status === "started" || status === "ended"
            ? status
            : "scheduled";
  return {
    left: away ? opponent : team,
    right: away ? team : opponent,
    side,
    score,
    state,
  };
}

function Faceoff() {
  return (
    <svg viewBox="-58 -62 116 124" aria-hidden="true">
      <circle r="51" />
      <circle r="4" />
      <path d="M-19-6h12V-16M19-6H7V-16M-19 6h12V16M19 6H7V16M-7-51v-8m14 8v-8M-7 51v8m14-8v8" />
    </svg>
  );
}

function Ice({ phase }: { phase?: GameState }) {
  const ref = useChangeMotion<HTMLDivElement>(phase, "ice");
  return (
    <div ref={ref} className="sport-ice" aria-hidden="true">
      <div>
        <Faceoff />
        <Faceoff />
      </div>
      <svg
        viewBox="0 0 206 200"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <path strokeWidth="5" d="M103 0v200" strokeDasharray="4 4" />
        <circle cx="103" cy="100" r="67" />
      </svg>
      <div>
        <Faceoff />
        <Faceoff />
      </div>
    </div>
  );
}

function GameReading({
  timing,
  startsAt,
}: {
  timing: ReturnType<typeof gameTime>;
  startsAt: number | null;
}) {
  const { top, score, struck, time, detail, label, won } = timing;
  const reading = useChangeMotion<HTMLDivElement>(
    score ? undefined : (time ?? label),
    "count",
  );
  const context = useChangeMotion<HTMLSpanElement>(
    score ? undefined : (detail ?? undefined),
    "count",
  );
  const timeText =
    time && startsAt != null ? (
      <SegmentTime
        time={time}
        dateTime={new Date(startsAt * 1000).toISOString()}
      />
    ) : null;
  return (
    <>
      {top && <span className="game-hero__top">{top}</span>}
      <div className="sport-reading" ref={reading}>
        {score ? (
          <SegmentScore home={score.left} away={score.right} />
        ) : timeText ? (
          struck ? (
            <s>{timeText}</s>
          ) : (
            timeText
          )
        ) : label !== top ? (
          <strong>{label}</strong>
        ) : null}
      </div>
      {detail && (
        <span
          ref={context}
          className="sport-detail"
          data-won={won || undefined}
        >
          {detail}
        </span>
      )}
    </>
  );
}

/** Supply epoch seconds from the same clock that controls the actions. */
export function GameHero(props: GameHeroProps) {
  const { left, right, rink, lockerRoom, jersey, headingId, under, compact } =
    props;
  const Heading = props.heading ?? ("top" in props || compact ? "h2" : "h1");
  const first = { ...left, name: left.name.trim() || "Team" };
  const second = right && {
    ...right,
    name: right.name.trim() || OPPONENT_FALLBACK,
  };
  const title = second
    ? `${first.name} vs ${second.name}`
    : `${first.name} practice`;
  const timing =
    "top" in props ? null : gameTime({ ...props, practice: !second });
  const side =
    "side" in props && second && props.side
      ? props.side === "home"
        ? "Home"
        : "Away"
      : null;
  const venue = [side, rink?.trim()].filter(Boolean).join(" · ");
  const facts: Fact[] = [];
  if (venue) facts.push({ icon: MapPin, text: venue });
  if (timing?.resultTime) facts.push({ icon: Clock3, text: timing.resultTime });
  if (
    props.keepGear ||
    !timing ||
    timing.stage === "scheduled" ||
    timing.stage === "started"
  ) {
    if (lockerRoom?.trim())
      facts.push({ icon: DoorOpen, text: lockerRoomName(lockerRoom) });
    if (jersey === "dark" || jersey === "light") {
      facts.push({
        icon: Shirt,
        text: jersey === "dark" ? "Dark jersey" : "Light jersey",
      });
    }
  }
  if (props.facts) facts.push(...props.facts);
  const Icon = "top" in props ? props.top.icon : null;
  return (
    <section className="game-hero" data-compact={compact || undefined}>
      <div className="sport-stage">
        <Ice phase={timing?.stage} />
        <div className="sport-board" data-practice={!second || undefined}>
          <Heading
            className="sport-matchup"
            id={headingId}
            tabIndex={headingId ? -1 : undefined}
            aria-label={title}
          >
            <span className="game-hero__team">
              <Crest team={first} size={56} decorative />
              <span className="game-hero__name">
                {first.name}
                {!second && " practice"}
              </span>
            </span>
            {second && (
              <span className="game-hero__team game-hero__team--right">
                <Crest team={second} size={56} decorative />
                <span className="game-hero__name">{second.name}</span>
              </span>
            )}
          </Heading>
          <div
            className="game-hero__when"
            data-tour={props.tour}
            data-tour-control={props.tour ? ".sport-reading" : undefined}
          >
            {"top" in props ? (
              <>
                <span className="game-hero__top">
                  {Icon && <Icon aria-hidden />}
                  {props.top.text}
                </span>
                <div className="sport-reading">{props.children}</div>
              </>
            ) : (
              timing && (
                <GameReading timing={timing} startsAt={props.startsAt} />
              )
            )}
          </div>
        </div>
      </div>
      <FactsRow
        items={facts}
        leading={
          timing?.unofficial && (
            <span className="badge badge--warning">Unofficial</span>
          )
        }
      />
      {under && <div className="sport-note">{under}</div>}
    </section>
  );
}
