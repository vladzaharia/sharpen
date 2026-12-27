import { type ReactNode, useEffect, useRef } from "react";
import { Failure, Group } from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { LEADERS_EMPTY } from "../../../src/copy";
import { recordOf } from "../../apps/calendar/record";
import styles from "../../apps/calendar/results.css?url";
import strips from "../../apps/calendar/schedule.css?url";
import type { PlayerGames } from "../../apps/player/api";
import { PlayerLoading } from "../../apps/player/shared";
import { useNoSignal } from "../../shell/failed";
import { usePane } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Leaders } from "./leaders";
import { Cup, Lamp, Whistle } from "./pictures";
import { ComingGames, ResultList, SeasonRecord } from "./results";
import { SeasonNone } from "./season-none";
import { SeasonSwitch, type SeasonTabsProps } from "./season-switch";
import { RecordWaits } from "./waits";

/** A read as far as the season shows it. */
export type SeasonRead = {
  data?: PlayerGames;
  /** What went wrong last, even over what is still shown. */
  error?: Error | null;
  retry: () => void;
};

type Segment = "results" | "leaders" | "upcoming";
const NOTHING: Record<Segment, string[]> = {
  results: ["No games", "yet"],
  leaders: LEADERS_EMPTY.split(/ (?=\S+$)/),
  upcoming: ["No games", "coming up"],
};
const PICTURE = { results: Lamp, leaders: Cup, upcoming: Whistle };

/** Whether a view that was read has nothing in it. */
export const seasonBare = (segment: Segment, data?: PlayerGames | null) =>
  !!data &&
  (segment === "leaders"
    ? !data.leaders?.points.length && !data.leaders?.goalies.length
    : !data.games.length);

/** Whether a pane stands beside the page that this view follows. */
function usePaneStood() {
  const { pane } = usePane();
  const stood = useRef<boolean>(undefined);
  stood.current ??= !!pane?.childElementCount;
  useEffect(() => {
    stood.current = !!pane?.childElementCount;
  });
  return stood.current;
}

/** The results or the leaders of a season, on the field of the team. */
export function SeasonGames<V extends string>({
  segment,
  field,
  holds,
  tabs,
  line,
  action,
  read,
  failed,
  shown,
  waiting,
  team,
  colors,
  className,
  ghosts = <PlayerLoading hero={false} />,
  bare = false,
  nothing = NOTHING[segment],
  art,
  empty,
  lead,
  between,
  children,
}: {
  segment: Segment;
  /** None until the results say whose color it is. */
  field?: Paint;
  /** What is read has its place before it is in, also on a ground not yet known. */
  holds?: boolean;
  tabs: SeasonTabsProps<V>;
  /** Under the tabs: the season, and how many. */
  line?: ReactNode;
  /** What this view can change, at the end of that line. */
  action?: ReactNode;
  read: SeasonRead;
  /** The app's own page for a view of which nothing could be read: it takes the field. */
  failed?: ReactNode;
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
  /** The view was read and has nothing in it (`seasonBare`). */
  bare?: boolean;
  /** Says so in its own words. */
  nothing?: string[];
  /** The drawing with it, in place of the view's own. */
  art?: ReactNode;
  /** The way on from there. */
  empty?: ReactNode;
  /** What leads the games to come, on the field under the views. */
  lead?: ReactNode;
  /** Under the record, above the games. */
  between?: ReactNode;
  children?: ReactNode;
}) {
  const Drawn = PICTURE[segment];
  const results = segment === "results";
  const leaders = segment === "leaders";
  const hold = usePaneStood();
  // Nothing older stands in it: the leaders are of one read.
  const lost =
    !!failed && !!read.error && !waiting && (leaders || !(shown || read.data));
  const silent = useNoSignal();
  const failure = read.error && !(silent && (shown || read.data)) && (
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
          data-none={bare || undefined}
          data-failed={lost || undefined}
          data-lead={(!!lead && !bare) || undefined}
          aria-busy={(waiting && !shown) || undefined}
          {...(field && paintProps(field))}
          data-dress={
            bare || lead || (results && shown && !recordOf(shown.games))
              ? ""
              : undefined
          }
        >
          <SeasonSwitch {...tabs} paint={field} line={line} action={action} />
          {lost
            ? failed
            : !leaders &&
              failure && (
                <div className="calendar-results__failed">{failure}</div>
              )}
          {!bare && lead}
          {results && !shown && waiting && holds && <RecordWaits />}
          {(bare || (results && shown)) && (
            <div
              className="calendar-results__kept"
              data-waiting={waiting || undefined}
            >
              {bare ? (
                <SeasonNone
                  team={team ?? "All teams"}
                  lines={nothing}
                  art={art ?? <Drawn />}
                >
                  {empty}
                </SeasonNone>
              ) : (
                <SeasonRecord
                  games={shown?.games ?? []}
                  team={team ?? "All teams"}
                />
              )}
            </div>
          )}
        </div>
        {between}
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
        {leaders && !bare && !lost && (
          <Leaders
            hold={hold}
            field={field}
            holds={holds}
            data={waiting || failure ? undefined : read.data}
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
  const silent = useNoSignal();
  const error = silent ? undefined : read.error;
  if (!read.data && !error && !hold) return null;
  return (
    <Touches of="results" title="Games" paint="black" waiting={waiting}>
      {read.data ? (
        <ComingGames
          games={read.data.games}
          now={read.data.now}
          action={action}
        >
          {children}
        </ComingGames>
      ) : (
        error && (
          // The way to the calendar stays when the games cannot be read.
          <div className="calendar-results__pane">
            <Group name="Next" action={action}>
              <Failure error={error} retry={read.retry} />
            </Group>
          </div>
        )
      )}
    </Touches>
  );
}
