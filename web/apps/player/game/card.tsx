import type { ReactNode } from "react";
import type { CrestTeam } from "../../../../packages/ui/src";
import {
  type CardProps,
  footOf,
  heightOf,
  lineItem,
  marks,
  type Part,
  signItem,
  wordItem,
} from "./card-frame";
import { GoalCard, NightCard, SeasonCard } from "./card-mine";
import {
  CardCrest,
  emsOf,
  groundsOf,
  ICE,
  Lamps,
  LeadArt,
  Lean,
  Letters,
  RISE,
  sizeOf,
  TAN,
  theirGround,
} from "./card-parts";
import { type CardKind, type Facts, scoreWord } from "./cards";
import { datedWords } from "./final";
import { moodOf } from "./lead";

/** Everything a picture shows that is not drawn here. */
export const picturesOf = ({ us, them }: Facts) =>
  [us.logoUrl, them.logoUrl, marks.ink, marks.snow].filter(
    (address) => !!address,
  ) as string[];

/** Every picture, drawn from the facts alone. */
export function Card({
  kind,
  shape = "story",
  names = true,
  ref,
  ...props
}: CardProps) {
  const tall = heightOf(shape);
  const Drawing = DRAWINGS[kind];
  return (
    <svg
      ref={ref}
      viewBox={`0 0 100 ${tall}`}
      className="stride-card"
      aria-hidden
    >
      <rect width="100" height={tall} fill="#000" />
      <Drawing
        {...props}
        names={names}
        tall={tall}
        square={shape === "square"}
      />
    </svg>
  );
}

function ScoreCard(part: Part) {
  const { facts, pictures, square, tall, names } = part;
  const { us, them, score: final, steps } = facts;
  const score = part.score ?? final;
  const grounds = groundsOf(us);
  const { word, fit } = scoreWord(facts);
  const foot = footOf(
    [
      wordItem(word, sizeOf(word, fit, 34)),
      ...(names && facts.scorers.length ? [lineItem(facts.scorers)] : []),
      signItem(us, datedWords(facts), part, grounds.light.fill),
    ],
    { tall, pad: square ? 13 : 14, gap: 3 },
  );
  const drawn = !square && steps.length > 0;
  // Without the goals the board goes down to the foot.
  const low = drawn ? 86 : foot.top + RISE - (square ? 0 : 1.3);
  const split =
    final.home === final.away ? 50 : final.home > final.away ? 66 : 34;
  const middle = drawn ? 44.6 : low / 2;
  const edge = (y: number) => split + (middle - y) * TAN;
  const theirs = theirGround(them, grounds.board.fill);
  const half = (team: CrestTeam, home: boolean) => {
    const wide = home ? split : 100 - split;
    const x = home ? split / 2 : 50 + split / 2;
    const goals = home ? score.home : score.away;
    const won = wide > 50;
    const tied = wide === 50;
    const digits = String(goals).length;
    const crest = square ? (won ? 19 : 12) : won ? 25 : tied ? 20 : 15;
    const each = Math.min(
      square ? (won ? 26 : tied ? 15 : 11.5) : won ? 28 : tied ? 22 : 16,
      (wide - (square && won ? 30 : 6)) / digits,
    );
    const size = Math.min(
      square ? 5 : 6,
      (wide - 5) / emsOf(team.name, "line"),
    );
    const y = (square ? 30.4 : drawn ? 43.9 : middle + 3) - x * TAN;
    const name = (middleX: number, at: number) => (
      <Lean x={middleX} y={at}>
        <Letters type="line" size={size} y={size * 0.334} textAnchor="middle">
          {team.name}
        </Letters>
      </Lean>
    );
    const high = each * (896 / 704);
    if (square && won) {
      const left = x - (crest + 3 + each * digits) / 2;
      const down = y - (crest + 1 + 5.5) / 2;
      return (
        <>
          <CardCrest
            team={team}
            pictures={pictures}
            x={left}
            y={down}
            size={crest}
          />
          {name(left + crest / 2, down + crest + 5)}
          <Winning won>
            <Lamps
              goals={goals}
              x={left + crest + 3 + (each * digits) / 2}
              y={y - high / 2}
              wide={each}
            />
          </Winning>
        </>
      );
    }
    const gap = square ? 0.6 : 2;
    const top = y - (crest + size * 1.15 + gap * 2 + high) / 2;
    return (
      <>
        <CardCrest
          team={team}
          pictures={pictures}
          x={x - crest / 2}
          y={top}
          size={crest}
        />
        {name(x, top + crest + gap + size * 0.575)}
        <Winning won={won}>
          <Lamps
            goals={goals}
            x={x}
            y={top + crest + gap * 2 + size * 1.15}
            wide={each}
          />
        </Winning>
      </>
    );
  };
  const unit = 100 / 390;
  const lead = steps.map(({ score: [ours, others] }) => ours - others);
  const high = Math.max(1, ...lead) - Math.min(0, ...lead);
  const deep = Math.min(...lead, 0) < 0 ? 22 : 0;
  const room = foot.top - 78.5 - 3 - (74 + 16 + deep) * unit;
  const step = Math.min(30 * unit, room / high);
  return (
    <>
      <path
        d={`M0 0H${edge(0)}L${edge(low)} ${low - edge(low) * TAN}L0 ${low}Z`}
        fill={grounds.board.fill}
      />
      <path
        d={`M${edge(0)} 0H100V${low - RISE}L${edge(low)} ${low - edge(low) * TAN}Z`}
        fill={theirs.fill}
      />
      <circle
        cx={split}
        cy={middle - 1.6}
        r={square ? 15 : 22.6}
        fill="none"
        stroke="#fff"
        strokeWidth="0.45"
        opacity="0.24"
      />
      <path
        d={`M${edge(0)} 0L${edge(low)} ${low - edge(low) * TAN}`}
        stroke="#e0263b"
        strokeWidth="1.7"
      />
      <g fill={grounds.board.ink}>{half(us, true)}</g>
      <g fill={theirs.ink}>{half(them, false)}</g>
      {drawn && (
        <g data-part="lead">
          <LeadArt
            names={names}
            steps={steps}
            us={us}
            them={them}
            pictures={pictures}
            top={78.5}
            unit={unit}
            sheet={74 * unit}
            step={step}
            line={4 * unit}
            height={
              foot.top - 78.5 - (part.names && facts.scorers.length ? 0 : 5)
            }
            label={{ top: 10 * unit, size: 20 * unit }}
          />
        </g>
      )}
      {foot.draw(grounds.light)}
    </>
  );
}

const Winning = ({ won, children }: { won: boolean; children: ReactNode }) => (
  <g
    data-part={won ? "winning" : undefined}
    style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
  >
    {children}
  </g>
);

function StepsCard({ facts, pictures, tall, now, names }: Part) {
  const { us, them, steps } = facts;
  const mood = moodOf(steps);
  const size = sizeOf(mood, 88);
  const foot = footOf([wordItem(mood, size)], {
    tall,
    pad: 16,
    gap: 0,
    bottom: 9,
  });
  const unit = 100 / 330;
  const { high, low } = steps.reduce(
    (most, { score: [ours, others] }) => ({
      high: Math.max(most.high, ours - others),
      low: Math.min(most.low, ours - others),
    }),
    { high: 1, low: 0 },
  );
  const sheet = 47 + RISE;
  const room = foot.top - sheet - 6 - (low < 0 ? 8 : 0);
  return (
    <>
      <rect width="100" height={tall} fill={ICE} />
      <LeadArt
        steps={steps}
        us={us}
        them={them}
        pictures={pictures}
        top={-RISE}
        unit={unit}
        sheet={sheet}
        step={Math.min(74 * unit, room / (high - low))}
        line={1.8}
        height={tall + 2 * RISE}
        label={{ top: 2 + RISE, size: 9 }}
        now={now}
        names={names}
      />
      {foot.draw(groundsOf(us).deep)}
    </>
  );
}

const DRAWINGS = {
  score: ScoreCard,
  steps: StepsCard,
  goal: GoalCard,
  night: NightCard,
  season: SeasonCard,
} satisfies Record<CardKind, (part: Part) => ReactNode>;
