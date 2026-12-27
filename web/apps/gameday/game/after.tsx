import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { type CSSProperties, useId } from "react";
import { Group, Sweater } from "../../../../packages/ui/src";
import { Cloth } from "../../../../packages/ui/src/sweater";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { wearOf } from "../../../../packages/ui/src/wear";
import { goalieLine, skaterLine } from "../../../brand/game-figures";
import { Badge } from "../../../ui";
import { useRollRows } from "../attendance";
import { useTabLink } from "../bench";
import { firstName } from "../day/words";
import type { ScreenProps } from "../frame";
import { countedRows } from "../night-goals";
import { effectiveMvp, MARK_BADGE, MARK_WORDS, type Mark } from "../ops";
import { placeWords, type Spot } from "./places";
import { ScoreBoard, Scorers } from "./scorers";

/** Small figures in a row, each under its word. */
export function Figures({
  items,
}: {
  items: { label: string; long?: string; value: number | string }[];
}) {
  return (
    <dl className="rally-game__figures">
      {items.map(({ label, long, value }) => (
        <div key={label}>
          <dt>{long ? <abbr title={long}>{label}</abbr> : label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Whether anything of the night was written down. */
export const hasNight = ({ game, ops }: ScreenProps) =>
  Boolean(
    effectiveMvp(game, ops) ||
      game.myLine ||
      game.goalRows?.length ||
      // "None" is said too.
      game.penalties,
  );

/** What the slab of the night says of it: the goals, else the first thing it has. */
export function nightWords({ game, ops }: ScreenProps) {
  const mvp = effectiveMvp(game, ops);
  if (game.goalRows?.length)
    return { name: "Our goals", fact: game.goalRows.length };
  if (mvp) return { name: "MVP", fact: firstName(mvp.name) };
  if (game.myLine) return { name: "Your game" };
  return { name: "Penalties", fact: game.penalties?.rows.length || "None" };
}

/** The MVP, our goals, the reader's own line and the penalties. */
export function NightBody({
  props,
  places,
}: {
  props: ScreenProps;
  places: Spot[];
}) {
  const { game, ops } = props;
  const mvp = effectiveMvp(game, ops);
  const spot = mvp && places.find(({ personId }) => personId === mvp.id);
  const line = game.myLine;
  const goals = game.goalRows ?? [];
  const { result } = game;
  const score =
    result && result.goalsFor !== null && result.goalsAgainst !== null
      ? { home: result.goalsFor, away: result.goalsAgainst }
      : null;
  const rows = countedRows(game, score, result?.decidedIn).map((row, at) => ({
    ...row,
    mine: goals[at]?.mine,
  }));
  const missing =
    game.nightGoals?.from === "night" &&
    goals.length < (game.result?.goalsFor ?? 0);
  return (
    <div className="rally-game__night">
      {(score || mvp) && (
        <div className="rally-game__final">
          {score && <ScoreBoard props={props} score={score} />}
          {mvp && (
            <div className="rally-game__mvp">
              <Sweater
                side="back"
                number={mvp.number ?? ""}
                name={mvp.name}
                colors={game.team?.jerseyColors?.home}
              />
              <p>
                <span>
                  <Trophy aria-hidden /> MVP
                </span>
                <strong>{mvp.name}</strong>
                {spot && <small>{placeWords(spot.slot)}</small>}
              </p>
            </div>
          )}
        </div>
      )}
      <div className="rally-game__told">
        {goals.length > 0 && (
          <Group name="Our goals" fact={missing ? undefined : goals.length}>
            <Scorers
              label="Our goals"
              rows={rows}
              colors={game.team?.jerseyColors?.home}
            />
          </Group>
        )}
        {line && (
          <Group name="Your game">
            <Figures
              items={
                line.goalie
                  ? goalieLine(line.saves, null, line.goalsAgainst)
                  : skaterLine(line.goals, line.assists, line.points, line.pim)
              }
            />
          </Group>
        )}
        {game.penalties && (
          <Group name="Penalties" fact={game.penalties.rows.length || "None"}>
            {null}
          </Group>
        )}
      </div>
    </div>
  );
}

/** How many came, and everybody of the lineup in a sweater: a mark in words, or an outline. */
export function CameBody({ props }: { props: ScreenProps }) {
  const { ids, lineup, statusOf } = useRollRows(props);
  const ghost = useId();
  const to = useTabLink(props);
  const count = (status: Mark) =>
    ids.filter((id) => statusOf(id) === status).length;
  const excused = count("excused");
  const seats = lineup.flatMap((group) => group.rows);
  const colors = props.game.team?.jerseyColors?.home;
  const room = seatRoom(seats.length);
  return (
    <div className="rally-game__came">
      <Figures
        items={[
          { label: "Here", value: count("here") },
          { label: "Late", value: count("late") },
          { label: "No-show", value: count("no_show") },
          { label: "Unmarked", value: count(null) },
          ...(excused ? [{ label: "Excused", value: excused }] : []),
        ]}
      />
      <svg className="rally-game__ghost" aria-hidden="true" focusable="false">
        <defs>
          <g id={ghost}>
            <Cloth kit={NO_CLOTH} />
          </g>
        </defs>
      </svg>
      <div className="rally-game__stand" style={room}>
        <ul className="rally-game__seats" aria-label="Attendance">
          {seats.map(({ person }) => {
            const status = statusOf(person.id);
            const mark =
              status && status !== "here" ? MARK_BADGE[status] : undefined;
            return (
              <li
                key={person.id}
                data-wear={wearOf(person.id)}
                data-mark={status ?? "none"}
              >
                {/* The roll call opens on this number. */}
                <Link
                  className="rally-game__seat"
                  {...to("roll")}
                  hash={`roll-${person.id}`}
                >
                  <Sweater
                    number={person.number}
                    colors={colors}
                    cloth={status ? undefined : ghost}
                  />
                  {mark && (
                    <span className="rally-game__mark" aria-hidden="true">
                      <Badge
                        fill={mark[1] === "warning" ? "warning" : "neutral"}
                      >
                        {mark[0]}
                      </Badge>
                    </span>
                  )}
                  <span aria-hidden="true">
                    {sweaterNameAmong(
                      person.name,
                      props.game.people.map(({ name }) => name),
                    )}
                  </span>
                  <span className="sr-only">
                    {[
                      person.name,
                      person.number,
                      status ? MARK_WORDS[status] : "Not marked",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** A sweater nobody was marked in has a seam and no cloth. */
const NO_CLOTH = {
  body: "none",
  yoke: "none",
  stripe: "none",
  line: "none",
  number: "none",
  rim: "none",
};

/** Columns and rows of the sweaters, on a phone and on a wide block, so that they are
 * as large as the block lets them be. */
function seatRoom(count: number) {
  const narrow = count > 12 ? 5 : 4;
  const wide = count > 20 ? 6 : count > 12 ? 5 : 4;
  return {
    "--cols-narrow": narrow,
    "--rows-narrow": Math.max(1, Math.ceil(count / narrow)),
    "--cols-wide": wide,
    "--rows-wide": Math.max(1, Math.ceil(count / wide)),
    "--rows-large": Math.max(1, Math.ceil(count / 3)),
  } as CSSProperties;
}
