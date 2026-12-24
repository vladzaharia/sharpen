import { Clock3, DoorOpen, type LucideIcon, MapPin, Shirt } from "lucide-react";
import type { ReactNode } from "react";
import { Matchup } from "../../packages/ui/src/matchup";
import { jerseyName, lockerRoomName, OPPONENT_FALLBACK } from "../../src/copy";
import { type GameState, type GameTime, gameTime } from "./clock";
import type { CrestTeam } from "./crest";
import type { Fact } from "./facts-row";
import { SegmentScore, SegmentTime } from "./segment";

type MatchupProps = {
  left: CrestTeam;
  /** Practices have a team and a clock, without an opponent. */
  right: CrestTeam | null;
  rink?: string | null;
  rinkAction?: ReactNode;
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

function GameReading({
  timing,
  startsAt,
}: {
  timing: ReturnType<typeof gameTime>;
  startsAt: number | null;
}) {
  const { top, score, struck, time, label } = timing;
  if (score) return <SegmentScore home={score.left} away={score.right} />;
  if (time && startsAt != null) {
    const clock = (
      <SegmentTime
        time={time}
        dateTime={new Date(startsAt * 1000).toISOString()}
      />
    );
    return struck ? <s>{clock}</s> : clock;
  }
  return label !== top ? <strong>{label}</strong> : null;
}

/** Supply epoch seconds from the same clock that controls the actions. */
export function GameHero(props: GameHeroProps) {
  const { left, right, rink, lockerRoom, jersey, headingId, under, compact } =
    props;
  const heading = props.heading ?? ("top" in props || compact ? "h2" : "h1");
  const first = { ...left, name: left.name.trim() || "Team" };
  const second = right && {
    ...right,
    name: right.name.trim() || OPPONENT_FALLBACK,
  };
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
  if (venue && !props.rinkAction) facts.push({ icon: MapPin, text: venue });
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
        text: jerseyName(jersey),
      });
    }
  }
  if (props.facts) facts.push(...props.facts);
  const badge = timing?.unofficial && (
    <span className="badge badge--warning">Unofficial</span>
  );
  const Icon = "top" in props ? props.top.icon : null;
  return (
    <Matchup
      tour={props.tour}
      left={first}
      right={second}
      heading={heading}
      headingId={headingId}
      compact={compact}
      facts={facts}
      leading={
        props.rinkAction ? (
          <>
            {badge}
            <MapPin aria-hidden />
            {side && <span>{side} · </span>}
            {props.rinkAction}
          </>
        ) : (
          badge
        )
      }
      under={under}
      phase={timing?.stage}
      readingKey={
        timing && !timing.score ? (timing.time ?? timing.label) : undefined
      }
      detail={
        timing?.spoken ? (
          <>
            <span aria-hidden>{timing.detail}</span>
            <span className="sr-only">{timing.spoken}</span>
          </>
        ) : (
          timing?.detail
        )
      }
      won={timing?.won || undefined}
      top={
        "top" in props ? (
          <>
            {Icon && <Icon aria-hidden />}
            {props.top.text}
          </>
        ) : (
          timing?.top
        )
      }
    >
      {"top" in props
        ? props.children
        : timing && <GameReading timing={timing} startsAt={props.startsAt} />}
    </Matchup>
  );
}
