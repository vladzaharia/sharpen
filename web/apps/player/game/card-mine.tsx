import {
  footOf,
  type Item,
  lineItem,
  MARGIN,
  type Part,
  signItem,
  wordItem,
} from "./card-frame";
import {
  CardSweater,
  emsOf,
  groundsOf,
  ICE,
  INK,
  LEAD,
  Lean,
  Letters,
  sizeOf,
  Word,
} from "./card-parts";
import { goalWords, nightWords, seasonWords } from "./cards";
import { datedWords } from "./final";

export function GoalCard(part: Part) {
  const { facts, names, square, tall } = part;
  const { goal, me, us } = facts;
  if (!goal) return null;
  const { word, fit, before, after, line } = goalWords(goal, me.first, names);
  const k = square ? 0.5 : 1;
  const { deep } = groundsOf(us);
  const foot = footOf(
    [
      wordItem(word, sizeOf(word, fit) * k),
      ...(line ? [lineItem([line])] : []),
      signItem(us, datedWords(facts), part, deep.fill),
    ],
    { tall, pad: square ? 10 : 15, gap: square ? 2.2 : 4 },
  );
  const at = square
    ? { step: [24, 36.5, 4], was: [53, 7], low: [25, 49], red: 58 }
    : { step: [27, 73, 7], was: [104, 9], low: [28, 97], red: 118 };
  const [stepX = 0, stepY = 0, pad = 0] = at.step;
  const [wasY = 0, wasSize = 0] = at.was;
  const [lowWide = 0, lowY = 0] = at.low;
  const big = sizeOf(after, 46) * k;
  return (
    <>
      <rect width="100" height={tall} fill={ICE} />
      <rect x="61" width="3.4" height={tall} fill="#1c50a8" />
      <Lean x={0} y={at.red}>
        <rect width="100" height="1.8" fill="#cf1f32" />
      </Lean>
      <Lean x={0} y={lowY}>
        <rect width={lowWide} height={tall} fill={LEAD} />
        <rect width={lowWide} height="2.2" fill={INK} />
      </Lean>
      <Lean x={0} y={at.red}>
        <rect width={lowWide} height="1.8" fill="#cf1f32" />
      </Lean>
      <Lean x={MARGIN} y={wasY + wasSize / 2}>
        <Letters type="tight" size={wasSize} y={wasSize * 0.334} fill={INK}>
          {before}
        </Letters>
      </Lean>
      <g data-part="step">
        <Lean x={stepX} y={stepY}>
          <rect width={100} height={tall} fill={INK} />
          <rect x="2.2" y="2.2" width={100} height={tall} fill={LEAD} />
          <Letters
            type="word"
            size={big}
            x={7.2 - 0.02 * big}
            y={2.2 + pad + 0.734 * big}
            fill={INK}
          >
            {after}
          </Letters>
        </Lean>
      </g>
      <g data-part="sweater">
        <CardSweater
          x={square ? 51 : 25}
          y={-1}
          size={square ? 37 : 74}
          number={goal.ours?.numeral ?? me.numeral}
          name={me.first}
          color={us.colour}
        />
      </g>
      {foot.draw(deep)}
    </>
  );
}

export function NightCard(part: Part) {
  const { facts, square, tall } = part;
  const { night, us, me } = facts;
  if (!night) return null;
  const { word, fit, line } = nightWords(night);
  const { light, deep } = groundsOf(us);
  const foot = footOf(
    [
      wordItem(word, sizeOf(word, fit) * (square ? 0.7 : 1)),
      ...(line ? [lineItem(line.split(", "))] : []),
      signItem(us, datedWords(facts), part, deep.fill),
    ],
    square
      ? { tall, pad: 13, gap: 2.4 }
      : { tall, pad: 15, gap: 3.4, least: 72 },
  );
  return (
    <>
      <rect width="100" height={tall} fill={light.fill} />
      <g data-part="sweater">
        <CardSweater
          x={square ? 43 : -2}
          y={square ? -1 : 6}
          size={square ? 53 : 104}
          ink={light.ink}
          number={me.numeral}
          name={me.first}
          color={us.colour}
        />
      </g>
      {foot.draw(deep)}
    </>
  );
}

export function SeasonCard(part: Part) {
  const { facts, square, tall } = part;
  const { season, us, me } = facts;
  if (!season) return null;
  const { number, fit, of, line, runs } = seasonWords(season);
  const { light, deep } = groundsOf(us);
  const h = square ? 8 : 15;
  const span = square ? 17 : 32;
  const each = 88 / Math.max(6, runs.length);
  const run: Item = {
    high: span,
    draw: (top) => (
      <Lean x={MARGIN} y={top + span}>
        <rect y="-1.2" width="88" height="1.2" fill={deep.ink} />
        {runs.map(([goals = 0, assists = 0], index) => {
          const bar = (from: number, points: number, fill: string) =>
            points > 0 && (
              <rect
                x={each * 0.13}
                y={-2 - (from + points) * h}
                width={each * 0.74}
                height={points * h - 0.8}
                fill={fill}
              />
            );
          return (
            <g
              // biome-ignore lint/suspicious/noArrayIndexKey: a game is its place in the season.
              key={index}
              transform={`translate(${each * index} 0) skewX(-5)`}
            >
              <g data-part="bar">
                {bar(0, goals, LEAD)}
                {bar(goals, assists, ICE)}
              </g>
            </g>
          );
        })}
      </Lean>
    ),
  };
  const foot = footOf(
    [
      ...(runs.length ? [run] : []),
      lineItem(line.split(", ")),
      signItem(us, season.name ?? facts.date, part, deep.fill),
    ],
    { tall, pad: square ? 11 : 17, gap: square ? 3.6 : 6 },
  );
  const numberSize = sizeOf(number, fit, 75) * (square ? 0.54 : 1);
  const ofSize = Math.min(square ? 11 : 21, 88 / emsOf(of, "word"));
  return (
    <>
      <rect width="100" height={tall} fill={light.fill} />
      <g data-part="number" fill={light.ink}>
        <Word x={5} top={square ? 6.5 : 13} size={numberSize}>
          {number}
        </Word>
      </g>
      <g data-part="of" fill={light.ink}>
        <Word x={MARGIN} top={square ? 34.5 : 76} size={ofSize}>
          {of}
        </Word>
      </g>
      <g data-part="sweater">
        <CardSweater
          x={square ? 53 : 52}
          y={square ? 1 : 25}
          size={square ? 45 : 53}
          ink={light.ink}
          number={me.numeral}
          name={me.first}
          color={us.colour}
        />
      </g>
      {foot.draw(deep)}
    </>
  );
}
