import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ComponentProps, useState } from "react";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { Paint } from "../../../packages/ui/src/paint";
import { SEASON_GOALS } from "../../../src/copy";
import type { GoalKind } from "../../../src/team/season-goals";
import {
  GoalSheet,
  GoalsField,
  GoalsStrip,
  GoalTold,
  StripStyles,
  stripWords,
} from "../../parts/season/goals";
import type { SeasonGoal } from "../../parts/season/goals-words";
import { playerPaths } from "../../routes";
import { Failed, useFailedPaint } from "../../shell/failed";
import { useFrame } from "../../shell/frame";
import { Pending } from "../../ui";
import { goalsQuery, type MyTeam } from "./api";
import { SeasonFrame } from "./season-frame";
import { useSeasonPlace } from "./season-read";
import { clubSearch } from "./shared";

/** The goals of the season shown, for a page that carries the strip. */
export function useSeasonGoals(team: string | undefined, season?: string) {
  const { guild } = useSeasonPlace();
  const read = useQuery({
    ...goalsQuery(guild, { team: team ?? "", season }),
    enabled: !!team,
  });
  return {
    goals: read.data?.goals?.goals ?? [],
    /** The page waits for it, so that nothing below the strip moves. */
    waiting: read.isLoading,
  };
}

export function SeasonGoalsLink({
  goals,
  team,
  season,
  over,
}: {
  goals: SeasonGoal[];
  team: string;
  season?: string;
  /** What stands under it. */
  over: "team" | "me";
}) {
  const { guild } = useSeasonPlace();
  if (!goals.length) return null;
  return (
    <>
      <StripStyles />
      <Link
        className="parts-goals__strip"
        data-over={over}
        aria-label={stripWords(goals)}
        to={playerPaths.profile}
        search={clubSearch(guild, {
          team,
          view: "goals",
          ...(season && { season }),
        })}
      >
        <GoalsStrip goals={goals} />
      </Link>
    </>
  );
}

/** What the team plays for, as its Captain set it. */
export function SeasonGoalsPage({
  team,
  paint,
  person,
  teamPicker,
}: {
  team: MyTeam;
  paint: Paint;
  person: string;
  teamPicker: ComponentProps<typeof SeasonFrame>["teamPicker"];
}) {
  const { guild, season } = useSeasonPlace();
  const { pane } = useFrame();
  const lost = useFailedPaint();
  const read = useQuery(goalsQuery(guild, { team: team.id, season }));
  const [chosen, choose] = useState<GoalKind>();
  const [open, setOpen] = useState(false);
  const held = read.data?.goals;
  const data = read.data && held && { ...read.data, goals: held };
  const goals = held?.goals ?? [];
  const told =
    goals.find(({ kind }) => kind === chosen) ??
    goals.find(({ state }) => state === "reached" && !held?.over) ??
    goals[0];
  const failed = !data && (read.isError || read.isPaused);
  return (
    <>
      <SeasonFrame
        of={told?.kind ?? "goals"}
        title={SEASON_GOALS}
        name={SEASON_GOALS}
        view="me"
        paint={failed ? lost : paint}
        picked={team.id}
        team={team}
        teamPicker={teamPicker}
        line={<p>{SEASON_GOALS}</p>}
        waits={!data && !failed}
        beside={
          pane && data && told ? (
            <GoalTold
              goal={told}
              data={data}
              guild={guild}
              season={season}
              name
            />
          ) : undefined
        }
      >
        {data ? (
          <GoalsField
            data={data}
            guild={guild}
            season={season}
            whose={person}
            pressed={told?.kind}
            sheet={!pane}
            onTell={(kind) => {
              choose(kind);
              setOpen(true);
            }}
          >
            {!goals.length && (
              <Link
                className={buttonClass({ variant: "primary", size: "big" })}
                to={playerPaths.schedule}
                search={clubSearch(guild)}
              >
                Calendar
              </Link>
            )}
          </GoalsField>
        ) : failed ? (
          <Failed
            under
            scene="unread"
            what="season goals"
            error={read.error}
            retry={() => void read.refetch()}
          />
        ) : (
          <div className="stride-season__none">
            <Pending />
          </div>
        )}
      </SeasonFrame>
      {open && !pane && data && told && (
        <GoalSheet
          goal={told}
          data={data}
          guild={guild}
          season={season}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
