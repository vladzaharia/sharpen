import { NumberField } from "@base-ui/react/number-field";
import { Minus, Plus } from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Crest, type CrestTeam } from "./crest.js";
import { feel } from "./feel.js";
import { move } from "./motion.js";
import { type Paint, paintProps } from "./paint.js";
import { Roll } from "./roll.js";

export type Score = { home: number; away: number };
export type ScoreTeam = CrestTeam & { paint: Paint };
type Side = keyof Score;

const MOST = 99;

/** The score after one side is set. The first goal lights both sides, one here
 * and none there. */
export function scored(
  score: Score | null,
  side: Side,
  goals: number,
  stepped = false,
): Score {
  const next = score ?? { home: 0, away: 0 };
  // From an unlit board a step up is the first goal, not a 0.
  const now = !score && stepped ? 1 : goals;
  return { ...next, [side]: Math.max(0, Math.min(MOST, Math.trunc(now))) };
}

/** Who takes the ice once the score stands. */
export const winner = ({ home, away }: Score): Side | null =>
  home === away ? null : home > away ? "home" : "away";

/** Seven lamps a digit, on the drawing of the clock's plain font. */
const lamps = [
  "11,7 17,0 36,0 42,7 36,14 17,14",
  "11,39 17,32 36,32 42,39 36,46 17,46",
  "11,71 17,64 36,64 42,71 36,78 17,78",
  ...[
    [0, 10],
    [38.6, 10],
    [0, 42],
    [38.6, 42],
  ].map(([x = 0, y = 0]) =>
    [
      [7.2, 0],
      [14.4, 7],
      [14.4, 19],
      [7.2, 26],
      [0, 19],
      [0, 7],
    ]
      .map(([dx = 0, dy = 0]) => `${x + dx},${y + dy}`)
      .join(" "),
  ),
];
const ADVANCE = 61.1;

function Digits({ goals, long }: { goals: number | null; long: number }) {
  const lit = useRef<HTMLSpanElement>(null);
  const before = useRef(goals);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = goals;
    if (was !== null || goals === null || !lit.current) return;
    // A lamp catches at the second try.
    move(
      lit.current,
      [
        { opacity: 1, offset: 0.2 },
        { opacity: 0.25, offset: 0.35 },
        { opacity: 1 },
      ],
      { from: { opacity: 0 }, ms: 260 },
    );
  }, [goals]);
  return (
    <>
      <svg
        viewBox={`0 0 ${ADVANCE * long} 78`}
        aria-hidden="true"
        className="ui-score-entry__lamps"
      >
        {Array.from({ length: long }, (_, index) =>
          lamps.map((points) => (
            <polygon
              // biome-ignore lint/suspicious/noArrayIndexKey: a lamp is its place.
              key={`${index} ${points}`}
              points={points}
              transform={`translate(${index * ADVANCE + 4} 0)`}
            />
          )),
        )}
      </svg>
      {goals !== null && (
        <span className="ui-score-entry__lit" ref={lit} aria-hidden>
          <Roll value={goals} />
        </span>
      )}
    </>
  );
}

function Half({
  side,
  team,
  goals,
  long,
  readOnly,
  invalid,
  onGoals,
}: {
  side: Side;
  team: ScoreTeam;
  goals: number | null;
  long: number;
  readOnly: boolean;
  invalid: boolean;
  onGoals: (goals: number, stepped: boolean, pressed: boolean) => void;
}) {
  const board = (field?: ReactNode) => (
    <>
      <span className="ui-score-entry__crest">
        <Crest team={team} size={56} decorative />
      </span>
      <b className="ui-score-entry__name">{team.name}</b>
      <span className="ui-score-entry__digits">
        <Digits goals={goals} long={long} />
        {field}
      </span>
    </>
  );
  const shared = {
    className: "ui-score-entry__half",
    "data-side": side,
    ...paintProps(team.paint),
  };
  if (readOnly)
    return (
      <div {...shared} aria-hidden>
        {board()}
        {/* The room of the buttons, so that nothing under the board moves. */}
        <span className="ui-score-entry__by" />
      </div>
    );
  return (
    <NumberField.Root
      {...shared}
      value={goals}
      min={0}
      max={MOST}
      allowWheelScrub
      onValueChange={(next, { reason, event }) => {
        // An emptied field waits for the next digit and keeps the score.
        if (next === null) return;
        const pressed =
          reason === "increment-press" || reason === "decrement-press";
        const up =
          reason === "increment-press" ||
          (reason === "keyboard" &&
            /^(ArrowUp|PageUp)$/.test((event as KeyboardEvent).key)) ||
          (reason === "wheel" && (event as WheelEvent).deltaY < 0);
        onGoals(next, up, pressed);
      }}
    >
      {board(
        <NumberField.Input
          className="ui-score-entry__field"
          aria-label={`${team.name}, goals`}
          aria-invalid={invalid || undefined}
          onFocus={(event) => event.currentTarget.select()}
        />,
      )}
      <span className="ui-score-entry__by">
        <NumberField.Decrement
          className="ui-score-entry__step"
          aria-label={`${team.name}, one less`}
          disabled={goals === null}
        >
          <Minus aria-hidden />
        </NumberField.Decrement>
        <NumberField.Increment
          className="ui-score-entry__step"
          aria-label={`${team.name}, one more`}
        >
          <Plus aria-hidden />
        </NumberField.Increment>
      </span>
    </NumberField.Root>
  );
}

/** The scoreboard somebody fills in: two fields, the red line between them and
 * digits that light at the first press. Read only it is the result, and the
 * winner takes the ice. */
export function ScoreEntry({
  home,
  away,
  value,
  onChange,
  readOnly = false,
  invalid,
  ref,
}: {
  home: ScoreTeam;
  away: ScoreTeam;
  /** `null` while nobody has set it: the lamps are off. */
  value: Score | null;
  onChange?: (value: Score) => void;
  readOnly?: boolean;
  /** The side whose number was refused. */
  invalid?: Side;
  ref?: Ref<HTMLElement>;
}) {
  const words = value
    ? `${home.name} ${value.home}, ${away.name} ${value.away}`
    : `${home.name} vs ${away.name}, no score yet`;
  const [pressed, setPressed] = useState(false);
  const [message, announce] = useState("");
  // A held button passes many numbers. Only the last is worth hearing.
  useEffect(() => {
    if (!pressed) return;
    const timer = setTimeout(() => announce(words), 400);
    return () => clearTimeout(timer);
  }, [pressed, words]);
  const long = value ? String(Math.max(value.home, value.away)).length : 1;
  const won = readOnly && value ? winner(value) : null;
  const half = (side: Side, team: ScoreTeam) => (
    <Half
      side={side}
      team={team}
      goals={value?.[side] ?? null}
      long={long}
      readOnly={readOnly}
      invalid={invalid === side}
      onGoals={(goals, stepped, byButton) => {
        setPressed(byButton);
        feel("tick");
        onChange?.(scored(value, side, goals, stepped));
      }}
    />
  );
  return (
    <section
      ref={ref}
      className="ui-score-entry"
      role={readOnly ? "img" : "group"}
      aria-label={words}
      data-won={won ?? undefined}
      data-static={readOnly || undefined}
      data-long={long > 1 || undefined}
    >
      <div className="ui-score-entry__board">
        <i
          className="ui-score-entry__paint"
          data-side="home"
          {...paintProps(home.paint)}
        />
        <i
          className="ui-score-entry__paint"
          data-side="away"
          {...paintProps(away.paint)}
        />
        <i className="ui-score-entry__line" />
        <i className="ui-score-entry__dot" />
        {half("home", home)}
        {half("away", away)}
      </div>
      {!readOnly && (
        <span className="sr-only" role="status">
          {message}
        </span>
      )}
    </section>
  );
}
