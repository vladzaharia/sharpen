import type { ReactNode } from "react";
import { Failure } from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { recordOf } from "../../apps/calendar/record";
import styles from "../../apps/calendar/results.css?url";
import strips from "../../apps/calendar/schedule.css?url";
import type { PlayerGames } from "../../apps/player/api";
import { PlayerLoading } from "../../apps/player/shared";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Leaders } from "./leaders";
import { ComingGames, ResultList, SeasonRecord } from "./results";
import { SeasonSwitch, type SeasonTabsProps } from "./season-switch";

/** A read as far as the season shows it. */
export type SeasonRead = {
  data?: PlayerGames;
  /** What went wrong last, even over what is still shown. */
  error?: Error | null;
  retry: () => void;
};

/** The results or the leaders of a season, on the field of the team. */
export function SeasonGames<V extends string>({
  segment,
  field,
  tabs,
  line,
  action,
  read,
  shown,
  waiting,
  team,
  colors,
  className,
  ghosts = <PlayerLoading hero={false} />,
  alone,
  empty,
  children,
}: {
  segment: "results" | "leaders" | "upcoming";
  /** None until the results say whose color it is. */
  field?: Paint;
  tabs: SeasonTabsProps<V>;
  /** Under the tabs: the season, and how many. */
  line?: ReactNode;
  /** What this view can change, at the end of that line. */
  action?: ReactNode;
  read: SeasonRead;
  /** The results that stand, also while others load. */
  shown: PlayerGames | null;
  waiting: boolean;
  /** Whose results they are; none are several teams'. */
  team?: string;
  /** The dark sweater of the team shown. */
  colors?: { primary: string; secondary: string };
  className?: string;
  /** What stands where the results will. */
  ghosts?: ReactNode;
  /** Nothing stands beside: the tabs take the width. */
  alone?: boolean;
  /** The way on when no game was played. */
  empty?: ReactNode;
  children?: ReactNode;
}) {
  const results = segment === "results";
  const leaders = segment === "leaders";
  const failure = read.error && (
    <Failure error={read.error} retry={read.retry} />
  );
  return (
    <>
      <Styles href={strips} />
      <Styles href={styles} />
      <div
        className={["calendar-results", className].filter(Boolean).join(" ")}
      >
        <div
          className="calendar-results__hero"
          data-record={results || undefined}
          data-leaders={leaders || undefined}
          data-alone={alone || undefined}
          {...(field && paintProps(field))}
          data-dress={
            results && shown && !recordOf(shown.games) ? "" : undefined
          }
        >
          <SeasonSwitch {...tabs} line={line} action={action} />
          {results && failure && (
            <div className="calendar-results__failed">{failure}</div>
          )}
          {results && shown && (
            <div
              className="calendar-results__kept"
              data-waiting={waiting || undefined}
            >
              <SeasonRecord games={shown.games} team={team ?? "All teams"} />
              {!shown.games.length && empty}
            </div>
          )}
        </div>
        {results &&
          (shown
            ? shown.games.length > 0 && (
                <div
                  className="calendar-results__list calendar-results__kept"
                  data-waiting={waiting || undefined}
                  aria-busy={waiting || undefined}
                  inert={waiting || undefined}
                >
                  <ResultList games={shown.games} teams={!team} />
                </div>
              )
            : waiting && (
                <div className="calendar-results__list">{ghosts}</div>
              ))}
        {leaders && (
          <Leaders
            data={waiting || read.error ? undefined : read.data}
            colors={colors}
            failed={!waiting && failure}
          />
        )}
        {children}
      </div>
    </>
  );
}

/** The games to come, beside the results. */
export function NextPane({
  read,
  action,
  hold = false,
  waiting,
  children,
}: {
  read: SeasonRead;
  action: ReactNode;
  /** Its place stands empty until the games are read. */
  hold?: boolean;
  /** The page it stands beside is still being read. */
  waiting?: boolean;
  children?: ReactNode;
}) {
  if (!read.data && !read.error && !hold) return null;
  return (
    <Touches of="results" title="Next" paint="black" waiting={waiting}>
      {read.data ? (
        <ComingGames
          games={read.data.games}
          now={read.data.now}
          action={action}
        >
          {children}
        </ComingGames>
      ) : (
        read.error && <Failure error={read.error} retry={read.retry} />
      )}
    </Touches>
  );
}
