import type { ReactNode, Ref } from "react";
import { Crest, type CrestTeam } from "./crest.js";
import { type Fact, FactsRow } from "./facts-row.js";
import { useChangeMotion } from "./motion.js";

function Faceoff() {
  return (
    <svg viewBox="-58 -62 116 124" aria-hidden="true">
      <circle r="51" />
      <circle r="4" />
      <path d="M-19-6h12V-16M19-6H7V-16M-19 6h12V16M19 6H7V16M-7-51v-8m14 8v-8M-7 51v8m14-8v8" />
    </svg>
  );
}

function Ice({ phase }: { phase?: string }) {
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

export type MatchupProps = {
  left: CrestTeam;
  /** A practice has one club and no opponent. */
  right: CrestTeam | null;
  top?: ReactNode;
  children: ReactNode;
  /** Change this when a reading is revised. A score animates itself. */
  readingKey?: string;
  phase?: string;
  detail?: ReactNode;
  won?: boolean;
  facts?: readonly Fact[];
  leading?: ReactNode;
  under?: ReactNode;
  heading?: "h1" | "h2" | "h3";
  headingId?: string;
  /** Anchor a guided step to the score or time. */
  tour?: string;
  compact?: boolean;
  ref?: Ref<HTMLElement>;
};

/** The caller resolves home and away order before providing a reading. */
export function Matchup({
  left,
  right,
  top,
  children,
  readingKey,
  phase,
  detail,
  won,
  facts = [],
  leading,
  under,
  heading: Heading = "h2",
  headingId,
  tour,
  compact,
  ref,
}: MatchupProps) {
  const title = right
    ? `${left.name} vs ${right.name}`
    : `${left.name} practice`;
  const reading = useChangeMotion<HTMLDivElement>(readingKey, "count");
  const context = useChangeMotion<HTMLSpanElement>(
    readingKey && typeof detail === "string" ? detail : undefined,
    "count",
  );
  return (
    <section
      ref={ref}
      className="game-hero"
      data-compact={compact || undefined}
    >
      <div className="sport-stage">
        <Ice phase={phase} />
        <div className="sport-board" data-practice={!right || undefined}>
          <Heading
            className="sport-matchup"
            id={headingId}
            tabIndex={headingId ? -1 : undefined}
            aria-label={title}
          >
            <span className="game-hero__team">
              <Crest team={left} size={56} decorative />
              <span className="game-hero__name">
                {left.name}
                {!right && " practice"}
              </span>
            </span>
            {right && (
              <span className="game-hero__team game-hero__team--right">
                <Crest team={right} size={56} decorative />
                <span className="game-hero__name">{right.name}</span>
              </span>
            )}
          </Heading>
          <div
            className="game-hero__when"
            data-tour={tour}
            data-tour-control={tour ? ".sport-reading" : undefined}
          >
            {top && <span className="game-hero__top">{top}</span>}
            <div className="sport-reading" ref={reading}>
              {children}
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
          </div>
        </div>
      </div>
      <FactsRow items={facts} leading={leading} />
      {under && <div className="sport-note">{under}</div>}
    </section>
  );
}

/** Two clubs in one line, home first. The crests speak for our own club. */
export function Versus({
  home,
  away,
  ours,
  size = 34,
}: {
  home: CrestTeam;
  away: CrestTeam;
  /** Whose page it is: the other club is the one that is written. */
  ours?: "home" | "away";
  size?: number;
}) {
  const written = ours === "away" ? home : away;
  return (
    <span className="ui-matchup">
      <Crest team={home} size={size} decorative />
      <Crest team={away} size={size} decorative />
      <span className="ui-matchup__words">
        {!ours && `${home.name} `}
        {ours === "away" ? "at" : "vs"} {written.name}
      </span>
    </span>
  );
}
