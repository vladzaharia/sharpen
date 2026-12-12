import {
  DoorOpen,
  type LucideIcon,
  MapPin,
  Shirt,
  UserRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { lockerRoomName, OPPONENT_FALLBACK } from "../../src/copy";
import type { GameTime } from "./clock";
import { Crest, type CrestTeam } from "./crest";
import { Dial, GameDial, type GameScore, ProgressDial } from "./dial";
import { type Fact, FactsRow } from "./facts-row";

type HeroProps = {
  rink?: string | null;
  facts?: readonly Fact[];
  under?: ReactNode;
  heading?: "h1" | "h2";
  headingId?: string;
};

type MatchupProps = HeroProps & {
  left: CrestTeam;
  /** Practices have a team and a clock, without an opponent. */
  right: CrestTeam | null;
  lockerRoom?: string | null;
  jersey?: string | null;
};

export type GameHeroProps = MatchupProps &
  (
    | (GameTime & { score?: GameScore | null })
    | { top: { icon?: LucideIcon; text: string }; children: ReactNode }
  );

export type SessionHeroProps = HeroProps & {
  title: string;
  when?: ReactNode;
  staff?: string | null;
  reviewed?: number | null;
  total?: number | null;
};

/** Shared ice, angled edge and fact strip for a matchup or a work session. */
function Hero({
  title,
  meter,
  rink,
  facts,
  under,
}: Pick<HeroProps, "rink" | "facts" | "under"> & {
  title: ReactNode;
  meter: ReactNode;
}) {
  const items: Fact[] = [];
  if (rink?.trim()) items.push({ icon: MapPin, text: rink.trim() });
  if (facts) items.push(...facts);
  return (
    <section className="game-hero">
      <div className="sport-stage">
        <div className="sport-ice" aria-hidden="true">
          <svg
            aria-hidden="true"
            viewBox="0 0 1000 430"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          >
            <path d="M500 0v430" strokeDasharray="6 5" strokeWidth="5" />
            <path d="M365 0v430M635 0v430" strokeWidth="8" />
            <circle cx="500" cy="215" r="78" />
            <circle cx="500" cy="215" r="6" fill="currentColor" />
            {[0, 660].flatMap((x) =>
              [0, 220].map((y) => (
                <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
                  <circle cx="170" cy="105" r="76" />
                  <path d="M143 95h16V81M197 95h-16V81M143 115h16v14M197 115h-16v14M160 29V14M180 29V14M160 181v15M180 181v15" />
                  <circle cx="170" cy="105" r="5" fill="currentColor" />
                </g>
              )),
            )}
          </svg>
        </div>
        {title}
        {meter}
      </div>
      {under && <div className="sport-note">{under}</div>}
      <FactsRow items={items} />
    </section>
  );
}

/** Supply epoch seconds from the same clock that controls the actions.
 * Custom readouts also share the ice and facts with timed matchups. */
export function GameHero(props: GameHeroProps) {
  const { left, right, rink, lockerRoom, jersey, headingId, under } = props;
  const Heading = props.heading ?? ("top" in props ? "h2" : "h1");
  const first = { ...left, name: left.name.trim() || "Team" };
  const second = right && {
    ...right,
    name: right.name.trim() || OPPONENT_FALLBACK,
  };
  const teams = second ? [first, second] : [first];
  const title = second
    ? `${first.name} vs ${second.name}`
    : `${first.name} practice`;
  const facts: Fact[] = [];
  if (lockerRoom?.trim())
    facts.push({ icon: DoorOpen, text: lockerRoomName(lockerRoom) });
  if (jersey === "dark" || jersey === "light") {
    facts.push({
      icon: Shirt,
      text: jersey === "dark" ? "Dark jersey" : "Light jersey",
    });
  }
  if (props.facts) facts.push(...props.facts);
  const top = "top" in props ? props.top : null;
  const Icon = top?.icon;
  return (
    <Hero
      rink={rink}
      facts={facts}
      under={under}
      title={
        <Heading
          className="sport-matchup"
          data-long={teams.some((team) => team.name.length > 13) || undefined}
          id={headingId}
          tabIndex={headingId ? -1 : undefined}
          aria-label={title}
        >
          {teams.map((team, i) => (
            <span
              className={`game-hero__team${i === 0 ? "" : " game-hero__team--right"}`}
              key={i === 0 ? "left" : "right"}
            >
              <Crest team={team} size={48} decorative />
              <span className="game-hero__name">
                {team.name}
                {!second && " practice"}
              </span>
            </span>
          ))}
        </Heading>
      }
      meter={
        "top" in props ? (
          <Dial
            label={
              <>
                {Icon ? <Icon aria-hidden /> : null}
                {props.top.text}
              </>
            }
          >
            {props.children}
          </Dial>
        ) : (
          <GameDial
            startsAt={props.startsAt}
            timeZone={props.timeZone}
            now={props.now}
            state={props.state}
            score={props.score}
          />
        )
      }
    />
  );
}

export function SessionHero({
  title,
  when,
  reviewed,
  total,
  rink,
  staff,
  facts = [],
  heading: Heading = "h1",
  headingId,
  under,
}: SessionHeroProps) {
  return (
    <Hero
      rink={rink}
      facts={
        staff?.trim()
          ? [{ icon: UserRound, text: staff.trim() }, ...facts]
          : facts
      }
      under={under}
      title={
        <div className="sport-session">
          <Heading id={headingId} tabIndex={headingId ? -1 : undefined}>
            {title}
          </Heading>
          {when && <span>{when}</span>}
        </div>
      }
      meter={
        reviewed != null && total != null ? (
          <ProgressDial label="Reviewed" value={reviewed} total={total} />
        ) : null
      }
    />
  );
}
