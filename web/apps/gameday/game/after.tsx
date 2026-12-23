import { Trophy } from "lucide-react";
import {
  Group,
  ListRow,
  Plate,
  RowList,
  Sweater,
} from "../../../../packages/ui/src";
import { goalieLine, skaterLine } from "../../../brand/game-figures";
import { Badge } from "../../../ui";
import { assistWords, periodWords } from "../../player/game/goals";
import { useRollRows } from "../attendance";
import { firstName } from "../day/words";
import type { ScreenProps } from "../frame";
import { effectiveMvp, MARK_BADGE, type Mark } from "../ops";
import { placeWords, type Spot } from "./places";

/** Small figures in a row, each under its word. */
export function Figures({
  items,
}: {
  items: { label: string; value: number | string }[];
}) {
  return (
    <dl className="rally-game__figures">
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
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
      game.penalties?.rows.length,
  );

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
  return (
    <div className="rally-game__night">
      {mvp && (
        <div className="rally-game__mvp">
          <Sweater
            side="back"
            number={mvp.number ?? ""}
            name={firstName(mvp.name)}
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
      <div className="rally-game__told">
        {goals.length > 0 && (
          <Group name="Our goals" fact={goals.length}>
            <RowList label="Our goals" cells={{ lead: true, fact: true }}>
              {goals.map((goal, at) => (
                <ListRow
                  // biome-ignore lint/suspicious/noArrayIndexKey: two goals can read the same
                  key={at}
                  lead={<Plate number={goal.numeral ?? null} me={goal.mine} />}
                  name={goal.scorer}
                  meta={assistWords(goal.assists) || undefined}
                  fact={[periodWords(goal), goal.time]
                    .filter(Boolean)
                    .join(" ")}
                />
              ))}
            </RowList>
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

/** How many came, and everybody who did not simply turn up. */
export function CameBody({
  props,
  places,
}: {
  props: ScreenProps;
  places: Spot[];
}) {
  const { ids, lineup, statusOf } = useRollRows(props);
  const count = (status: Mark) =>
    ids.filter((id) => statusOf(id) === status).length;
  const excused = count("excused");
  const others = lineup
    .flatMap((group) => group.rows)
    .flatMap(({ person }) => {
      const status = statusOf(person.id);
      return status && status !== "here" ? [{ person, status }] : [];
    });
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
      {others.length > 0 && (
        <RowList label="Attendance" cells={{ lead: true, fact: true }}>
          {others.map(({ person, status }) => {
            const [label, tone] = MARK_BADGE[status];
            const spot = places.find(({ personId }) => personId === person.id);
            return (
              <ListRow
                key={person.id}
                lead={<Plate number={person.number} />}
                name={person.name}
                meta={spot && placeWords(spot.slot)}
                fact={<Badge tone={tone}>{label}</Badge>}
              />
            );
          })}
        </RowList>
      )}
    </div>
  );
}
