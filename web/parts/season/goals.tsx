import { useQuery } from "@tanstack/react-query";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
} from "react";
import {
  Crest,
  celly,
  Group,
  ListRow,
  Poster,
  RowList,
  useMotion,
} from "../../../packages/ui/src";
import { SEASON_GOAL_NAMES, SEASON_GOALS } from "../../../src/copy";
import { GOAL_KINDS, type GoalKind } from "../../../src/team/season-goals";
import { recordOf } from "../../apps/calendar/record";
import { SHARED } from "../../apps/page-actions";
import {
  gamesQuery,
  type PlayerGameRow,
  type Read,
  type TeamGoals,
} from "../../apps/player/api";
import { endedWords } from "../../apps/player/calendar-look";
import { crestOf } from "../../apps/player/next/parts";
import { dateShort, plural } from "../../apps/player/shared";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import styles from "./goals.css?url";
import {
  countsUp,
  didItsPart,
  farOf,
  type GoalCounts,
  goalWords,
  headOf,
  nowWords,
  numberWords,
  type SeasonGoal,
  shareOf,
  stripPlaces,
  unitOf,
} from "./goals-words";
import { useSeasonLinks } from "./links";

const at = (share: number) => ({ "--p": share }) as CSSProperties;
const FRAME = "M5 50V22Q5 5 24 5H64Q83 5 83 22V50";
/** Out of reach, it stands off its pegs. */
const Net = ({ off }: { off?: boolean }) => (
  <svg className="parts-goals__net" viewBox="0 0 88 52" aria-hidden="true">
    <g transform={off ? "translate(15 -9) rotate(21 44 52)" : undefined}>
      <path data-sheet d={FRAME} />
      <path
        data-mesh
        d="M16 50V12M28 50V6M40 50V6M52 50V6M64 50V6M75 50V12M6 18H82M5 29H83M5 40H83"
      />
      <path data-frame d={FRAME} />
    </g>
  </svg>
);
const Lamp = () => (
  <svg className="parts-goals__lamp" viewBox="0 0 34 22" aria-hidden="true">
    <path data-light d="M7 20V13a10 10 0 0 1 20 0v7z" />
    <path data-foot d="M4 21h26" />
    <path data-rays d="M1 8-4 5M33 8l5-3M8 0 5-5M26 0l3-5" />
  </svg>
);
/** The two cuts a skater leaves behind the puck, wide at the start and gone at the end. */
const [LEFT_EDGE, RIGHT_EDGE] = [-6, 6].map((side) =>
  Array.from({ length: 41 }, (_, step) => {
    const x =
      50 + Math.sin((step / 40) * Math.PI * 5) * 36 * (1 - step / 44) + side;
    return `${step ? "L" : "M"}${x.toFixed(1)} ${100 - step * 2.5}`;
  }).join(""),
);
const Wake = () => (
  <svg
    className="parts-goals__wake"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <path d={LEFT_EDGE} />
    <path d={RIGHT_EDGE} />
  </svg>
);

/** The sheet of ice: a net for every goal, and the puck as far up as the team is. */
function Ice({
  goals,
  over,
  pressed,
  trying,
  sheet,
  onTell,
  ice,
  count,
  children,
}: {
  goals: SeasonGoal[];
  over: boolean;
  /** The one told beside the ice. */
  pressed?: GoalKind;
  /** The one whose number is being chosen. */
  trying?: GoalKind;
  /** A press opens a sheet instead. */
  sheet: boolean;
  onTell: (kind: GoalKind) => void;
  ice: RefObject<HTMLDivElement | null>;
  /** How far the season is while no goal says it. */
  count?: GoalCounts;
  children?: ReactNode;
}) {
  const any = goals[0] ?? count;
  const share = any ? shareOf(any) : null;
  const all = any?.left != null ? any.played + any.left : 0;
  return (
    <div
      ref={ice}
      className="parts-goals__ice"
      data-empty={goals.length ? undefined : ""}
      data-trying={trying ? "" : undefined}
    >
      <i className="parts-goals__line" style={at(0.3)} />
      <i className="parts-goals__line" data-red style={at(0.5)} />
      <i className="parts-goals__line" style={at(0.7)} />
      <i className="parts-goals__line" data-goal style={at(1)} />
      {any &&
        Array.from({ length: all }, (_, index) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: the games of a season, in their order
            key={index}
            className="parts-goals__game"
            data-played={index < any.played ? "" : undefined}
            style={at((index + 1) / all)}
          />
        ))}
      {any && share !== null && (
        <>
          {!over && <i className="parts-goals__today" style={at(share)} />}
          <span
            className="parts-goals__count"
            style={at(share)}
            aria-hidden="true"
          >
            {any.played}
          </span>
        </>
      )}
      <div
        className="parts-goals__lanes"
        style={{ "--n": Math.max(1, goals.length) } as CSSProperties}
      >
        {goals.map((goal, index) => (
          <button
            key={goal.kind}
            type="button"
            className="parts-goals__lane"
            data-goal={goal.kind}
            data-state={goal.state}
            data-dim={trying && trying !== goal.kind ? "" : undefined}
            aria-label={goalWords(goal)}
            aria-haspopup={sheet ? "dialog" : undefined}
            aria-pressed={sheet ? undefined : (trying ?? pressed) === goal.kind}
            onClick={() => onTell(goal.kind)}
            style={{ "--i": index, ...at(farOf(goal)) } as CSSProperties}
          >
            <span className="parts-goals__aim">
              <b>
                {numberWords(goal.kind, goal.number)}
                {GOAL_KINDS[goal.kind].atMost && <small>max</small>}
              </b>
              {unitOf(goal.kind)}
            </span>
            <i className="parts-goals__crease" />
            <Net off={goal.state === "out"} />
            <Wake />
            {goal.state === "reached" && <Lamp />}
            <span className="parts-goals__puck">
              {nowWords(goal.kind, goal.now)}
            </span>
          </button>
        ))}
        {!goals.length && (
          <span
            className="parts-goals__lane"
            style={{ "--i": 0, "--p": 0 } as CSSProperties}
          >
            <i className="parts-goals__crease" />
            <Net />
          </span>
        )}
      </div>
      {children && (
        <div
          className="parts-goals__stand"
          data-paint={goals.length ? undefined : "accent"}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** The game a goal was reached in is kept on the device, so the lamp goes on for it once. */
function firstLook(key: string, game: string) {
  try {
    if (localStorage.getItem(key) === game) return false;
    localStorage.setItem(key, game);
    return true;
  } catch {
    return false;
  }
}

function useLamp(
  ice: RefObject<HTMLDivElement | null>,
  goals: SeasonGoal[],
  whose: string,
) {
  const { still } = useMotion();
  const reached = goals
    .filter(({ state, reachedGame }) => state === "reached" && reachedGame)
    .map(({ kind, reachedGame }) => `${kind}/${reachedGame}`)
    .join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for a goal reached
  useEffect(() => {
    if (!reached) return;
    const timers = reached.split(" ").flatMap((entry) => {
      const [kind = "", game = ""] = entry.split("/");
      if (!firstLook(`sharpen-goal/${whose}/${kind}`, game) || still) return [];
      const lane = ice.current?.querySelector(`[data-goal="${kind}"]`);
      const net = lane?.querySelector(".parts-goals__net");
      lane
        ?.querySelector(".parts-goals__puck")
        ?.animate(
          [
            { transform: "translateY(190px)" },
            { transform: "translateY(-8px)", offset: 0.72 },
            { transform: "none" },
          ],
          { duration: 460, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
        );
      lane
        ?.querySelector(".parts-goals__lamp")
        ?.animate([{ opacity: 0.2 }, { opacity: 1 }], {
          duration: 240,
          iterations: 6,
          direction: "alternate",
          delay: 380,
          fill: "backwards",
        });
      return net
        ? [window.setTimeout(() => celly(net, { kind: "target" }), 380)]
        : [];
    });
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [reached, whose]);
}

/** What the results add to the goals: the score and the crest of a game, and the record. */
function useResults(
  guild: string,
  team: string,
  season: string | undefined,
  enabled: boolean,
) {
  return useQuery({
    ...gamesQuery(guild, {
      segment: "results",
      team,
      ...(season && { season }),
    }),
    enabled,
    // Without them a game still says its opponent and what it brought.
    retry: false,
  }).data?.games;
}

/** The words and the ice under the tabs. */
export function GoalsField({
  data,
  guild,
  season,
  whose,
  trying,
  pressed,
  sheet,
  onTell,
  children,
}: {
  data: Read<TeamGoals> & { goals: NonNullable<TeamGoals["goals"]> };
  guild: string;
  /** An older season, where one was picked. */
  season?: string;
  /** Who looks, for the lamp that goes on once. */
  whose: string;
  /** The goal as it would stand with the number being chosen. */
  trying?: SeasonGoal;
  pressed?: GoalKind;
  sheet: boolean;
  onTell: (kind: GoalKind) => void;
  children?: ReactNode;
}) {
  const ice = useRef<HTMLDivElement>(null);
  const { goals, over, teamId } = data.goals;
  const results = useResults(guild, teamId, season, over);
  const record = results && recordOf(results)?.digits;
  const shown = !trying
    ? goals
    : goals.some(({ kind }) => kind === trying.kind)
      ? goals.map((goal) => (goal.kind === trying.kind ? trying : goal))
      : [...goals, trying];
  useLamp(ice, goals, `${guild}/${whose}/${teamId}/${data.goals.season}`);
  const { lede, lines } = headOf(
    data.goals,
    data.seasons?.find(({ id }) => id === data.goals.season)?.name,
    record,
  );
  return (
    <>
      <Styles href={styles} />
      <div className="parts-goals__head">
        <Poster lede={lede} lines={[...lines]} cap={0.2} />
      </div>
      <Ice
        ice={ice}
        goals={shown}
        count={data.goals.counts?.[0]}
        over={over}
        pressed={pressed}
        trying={trying?.kind}
        sheet={sheet}
        onTell={onTell}
      >
        {children}
      </Ice>
    </>
  );
}

const broughtWords = (
  kind: GoalKind,
  value: number,
  game: PlayerGameRow | undefined,
) => {
  if (kind === "wins") {
    const { text, digits } = game ? endedWords(game) : { text: "", digits: "" };
    return text ? [text, digits].filter(Boolean).join(" ") : value ? "Won" : "";
  }
  if (kind === "in") return `${value} in`;
  if (kind === "pp") return value ? plural(value, "goal") : "None";
  if (kind === "pen")
    return value ? plural(value, "penalty", "penalties") : "None";
  return String(value);
};

/** One goal told: the number, a dot for every game, what is left, and the last games. */
export function GoalTold({
  goal,
  data,
  guild,
  season,
  name,
  children,
}: {
  goal: SeasonGoal;
  data: Read<TeamGoals> & { goals: NonNullable<TeamGoals["goals"]> };
  guild: string;
  season?: string;
  /** Its name over it, where no title says it. */
  name?: boolean;
  children?: ReactNode;
}) {
  const { Game } = useSeasonLinks();
  const { kind, number, now, played, left, games } = goal;
  const { over, teamId } = data.goals;
  const results = useResults(guild, teamId, season, games.length > 0);
  const { average, atMost } = GOAL_KINDS[kind];
  const number_ = numberWords(kind, number);
  const last = games.at(-1);
  const figures: [string, ReactNode][] = over
    ? []
    : [
        ...(countsUp(kind) && now !== null && now < number
          ? [["To go", number - now] as [string, ReactNode]]
          : []),
        ...(left === null ? [] : [["Games left", left] as [string, ReactNode]]),
        ...(countsUp(kind)
          ? goal.rate === null
            ? []
            : [["At this rate", goal.rate] as [string, ReactNode]]
          : last
            ? [["Last game", last.value] as [string, ReactNode]]
            : []),
      ];
  return (
    <div className="parts-goals__told">
      <Styles href={styles} />
      {name && <h2>{SEASON_GOAL_NAMES[kind]}</h2>}
      <p className="parts-goals__tally">
        {nowWords(kind, now)}
        <small>
          {atMost
            ? `${number_} max`
            : average
              ? `Goal ${number_}`
              : `of ${number_}`}
        </small>
      </p>
      <div
        className="parts-goals__nights"
        role="img"
        aria-label={
          left === null
            ? plural(played, "game")
            : `${played} of ${plural(played + left, "game")} played`
        }
      >
        {games.map(({ id, value }) => (
          <i key={id} data-good={didItsPart(goal, value) ? "" : undefined}>
            {kind === "wins" ? "" : value}
          </i>
        ))}
        {Array.from({ length: left ?? 0 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: games to come are all alike here
          <i key={`left-${index}`} data-left />
        ))}
      </div>
      {figures.length > 0 && (
        <p className="stride-season__figures">
          {figures.map(([label, value]) => (
            <span key={label}>
              <small>{label}</small>
              <b>{value}</b>
            </span>
          ))}
        </p>
      )}
      {games.length > 0 && (
        <Group name="Games">
          <RowList label="Games" cells={{ lead: true, fact: true }}>
            {games
              .slice(-4)
              .reverse()
              .map((game) => {
                const row = results?.find(({ id }) => id === game.id);
                return (
                  <ListRow
                    key={game.id}
                    lead={
                      row ? (
                        crestOf(row)
                      ) : (
                        <Crest
                          team={{ name: game.opponent }}
                          size={32}
                          decorative
                        />
                      )
                    }
                    name={game.opponent}
                    meta={
                      <span>{dateShort(game.startsAt, data.timeZone)}</span>
                    }
                    fact={broughtWords(kind, game.value, row)}
                    open={<Game origin="games" gameId={game.id} />}
                  />
                );
              })}
          </RowList>
        </Group>
      )}
      {children && <div className="parts-goals__do">{children}</div>}
    </div>
  );
}

/** On a phone a goal is told in a sheet over the ice. */
export function GoalSheet({
  onClose,
  addressed,
  ...told
}: Parameters<typeof GoalTold>[0] & {
  onClose: () => void;
  addressed?: boolean;
}) {
  return (
    <Task
      {...(addressed && SHARED)}
      title={SEASON_GOAL_NAMES[told.goal.kind]}
      paint="snow"
      onClose={onClose}
    >
      <GoalTold {...told} />
    </Task>
  );
}

export const stripWords = (goals: SeasonGoal[]) =>
  [SEASON_GOALS, ...goals.map(goalWords)].join(". ");

/** The same ice across a page of the season. It stands in a link of class `parts-goals__strip`. */
export function GoalsStrip({ goals }: { goals: SeasonGoal[] }) {
  const put = (x: number, y: number) =>
    ({
      "--x": `${(x * 100).toFixed(1)}%`,
      "--xf": x,
      "--y": `${y}px`,
    }) as CSSProperties;
  return (
    <>
      <span className="parts-goals__strip-ice">
        <i style={{ "--x": "30%" } as CSSProperties} />
        <i data-red style={{ "--x": "48%" } as CSSProperties} />
        <i style={{ "--x": "66%" } as CSSProperties} />
        <i data-goal style={{ "--x": "83.5%" } as CSSProperties} />
      </span>
      <span className="parts-goals__strip-net" style={put(0.845, 12)}>
        <svg viewBox="0 0 30 50" aria-hidden="true">
          <path data-frame d="M2 3H16Q28 3 28 14V36Q28 47 16 47H2" />
          <path data-mesh d="M9 5V45M17 5V45M4 15H26M4 25H26M4 35H26" />
        </svg>
      </span>
      <span className="parts-goals__strip-name" style={put(0.05, 13)}>
        {SEASON_GOALS}
      </span>
      {stripPlaces(goals).map(({ goal, x }) => (
        <span
          key={goal.kind}
          className="parts-goals__strip-puck"
          data-state={goal.state}
          style={put(x, 28)}
        >
          {nowWords(goal.kind, goal.now)}
        </span>
      ))}
    </>
  );
}

export function StripStyles() {
  return <Styles href={styles} />;
}
