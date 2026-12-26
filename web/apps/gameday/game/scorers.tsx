import { type Score, ScoreEntry, Sweater } from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import type { JerseyPair } from "../../../../src/core/jerseys";
import { Styles } from "../../../shell/styles";
import { homeOf } from "../bench";
import { ourDeepPaint, ownCrest, theirCrest } from "../day/parts";
import type { ScreenProps } from "../frame";
import type { DayGame } from "../jobs";
import type { Row } from "../night-goals";
import styles from "./scorers.css?url";

/** The two teams of the scoreboard, ours on the left. */
export const teamsOf = (props: ScreenProps) => {
  const { game } = props;
  const theirs = game.opponentColor as string | null;
  return {
    home: { ...ownCrest(homeOf(props)), paint: ourDeepPaint(homeOf(props)) },
    away: {
      ...theirCrest(game as unknown as DayGame),
      paint: (theirs ? { team: theirs, deep: true } : "steel") as Paint,
    },
  };
};

/** The final in the scoreboard's digits, from edge to edge. */
export function ScoreBoard({
  props,
  score,
}: {
  props: ScreenProps;
  score: Score;
}) {
  return (
    <div className="rally-scorers__score">
      <Styles href={styles} />
      <ScoreEntry {...teamsOf(props)} value={score} readOnly />
    </div>
  );
}

/** Our goals in order: who scored in their sweater, who helped, and the score after it. */
export function Scorers({
  label,
  rows,
  colors,
  disabled,
  onPick,
}: {
  label: string;
  rows: (Row & { mine?: boolean })[];
  colors?: JerseyPair;
  disabled?: boolean;
  /** Makes each goal a button. */
  onPick?: (at: number) => void;
}) {
  return (
    <div
      className="rally-scorers"
      data-many={rows.length > 6 || undefined}
      data-two={rows.length > 2 || undefined}
    >
      <Styles href={styles} />
      <ul aria-label={label}>
        {rows.map((row, at) => {
          const goal = (
            <>
              <Sweater number={row.number} colors={colors} />
              <span className="rally-scorers__who">
                <b>{row.name ?? `Goal ${at + 1}`}</b>
                {row.meta && <small>{row.meta}</small>}
              </span>
              {row.fact && (
                <span className="rally-scorers__at">{row.fact}</span>
              )}
            </>
          );
          const look = {
            className: "rally-scorers__goal",
            "data-open": row.name ? undefined : "",
            "data-mine": row.mine || undefined,
          };
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a goal is its place in the order
            <li key={at}>
              {onPick ? (
                <button
                  type="button"
                  {...look}
                  disabled={disabled}
                  onClick={() => onPick(at)}
                >
                  {goal}
                </button>
              ) : (
                <div {...look}>{goal}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
