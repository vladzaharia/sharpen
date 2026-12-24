import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import {
  Crest,
  Group,
  ListRow,
  RowList,
  Sweater,
} from "../../../packages/ui/src";
import { lineWords } from "../../parts/season/card";
import type { SeasonGame } from "../../parts/season/log";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import { gameQuery, type PlayerMe } from "./api";
import { iceColors } from "./game/card-parts";
import { beyond } from "./game/final";
import { clothOf } from "./game/flow";
import flow from "./game/flow.css?url";
import { type GoalStep, goalSteps } from "./game/goals";
import { isWhole, leadOf } from "./game/lead";
import { GameDetailsLink } from "./game-link";
import { scoreOf } from "./next/words";
import { dateShort } from "./shared";

const words = (game: SeasonGame) =>
  [game.mvp && "MVP", lineWords(game)].filter(Boolean).join(", ");

/** Every goal of a game, or none when one is missing. */
export function useSteps(game: SeasonGame | undefined): GoalStep[] {
  const { guild } = useWorkspace();
  const { data } = useQuery({
    ...gameQuery(guild, game?.id ?? ""),
    enabled: !!game?.score,
  });
  const score = data && scoreOf(data.game);
  if (!score || !data.played) return [];
  const steps = goalSteps(data.played);
  return isWhole(steps, score, !!beyond(data.game.result?.decidedIn))
    ? steps
    : [];
}

/** The game I am proud of: its goals on the ice, or a plain row. */
export function BestNight({
  game,
  plain,
}: {
  game: SeasonGame;
  /** With coaching beside it, one row is enough. */
  plain: boolean;
}) {
  const steps = useSteps(plain ? undefined : game);
  const when = dateShort(game.startsAt, game.zone);
  if (!steps.length)
    return (
      <Group name="Best night">
        <RowList label="Best night" cells={{ lead: true, fact: true }}>
          <ListRow
            lead={<Crest team={game.opponent} size={32} decorative />}
            open={
              <GameDetailsLink origin="profile" gameId={game.id}>
                {null}
              </GameDetailsLink>
            }
            name={words(game)}
            meta={`${game.opponent.name}, ${when}`}
            fact={game.score}
          />
        </RowList>
      </Group>
    );
  return (
    <Group name="Best night" fact={when} className="stride-season__best-group">
      <Styles href={flow} />
      <GameDetailsLink
        className="stride-season__best"
        origin="profile"
        gameId={game.id}
      >
        <Strip steps={steps} game={game} />
        <p>
          <b>{words(game)}</b>
          <span>{game.score}</span>
        </p>
      </GameDetailsLink>
    </Group>
  );
}

function Strip({ steps, game }: { steps: GoalStep[]; game: SeasonGame }) {
  const { at, height, under, level, edge, area, fit } = leadOf(steps, true);
  const color = game.row?.teamColor;
  return (
    <div
      className="stride-flow"
      aria-hidden
      style={
        {
          ...iceColors,
          "--steps": height,
          "--below-line": under,
          "--fit": fit,
        } as CSSProperties
      }
    >
      <div className="stride-flow__ice">
        {["1st", "2nd", "3rd"].map((period, third) => (
          <span
            key={period}
            className="stride-flow__period"
            style={{ "--x": (88 / 3) * third } as CSSProperties}
          >
            {period}
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path className="stride-flow__lead" d={area} />
          <path
            className="stride-flow__edge"
            d={edge}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <i className="stride-flow__tied" />
        <ol>
          {steps.map((step, index) => (
            <li
              key={step.key}
              data-goal={index}
              data-theirs={!step.ours || undefined}
              style={
                { "--x": at[index], "--level": level[index] } as CSSProperties
              }
            >
              <span>
                {step.ours ? (
                  <Sweater number={step.ours.numeral} colors={clothOf(color)} />
                ) : (
                  <Crest team={game.opponent} size={28} decorative />
                )}
                <b>{step.score.join("–")}</b>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export const hasPlus = (person: PlayerMe) =>
  person.teams.some(({ hone }) => hone === "plus");
