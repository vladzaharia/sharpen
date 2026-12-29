import { Link, useSearch } from "@tanstack/react-router";
import {
  ArrowRight,
  Calendar,
  History,
  LayoutGrid,
  ListChecks,
  Pencil,
  Play,
  Share2,
  Trophy,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { BlockProps, PlanPart } from "../../../../packages/ui/src";
import {
  Action,
  Actions,
  Button,
  Foot,
  ListRow,
  PlanBar,
  Poster,
  RowList,
  ToScale,
} from "../../../../packages/ui/src";
import { START_SESSION } from "../../../../src/copy";
import { draftSummary } from "../../../../src/team/smartmatch/reasons";
import { groupLabel } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { summaries } from "../../../../src/training/summary";
import { playerPaths } from "../../../routes";
import { plural } from "../../../team/format";
import { scopedSearch } from "../../../workspace";
import { when } from "../data";
import { DraftSheet } from "../draft";
import type { HomeProps } from "../hub";
import { canSave, draftOf } from "../practice/session";
import { type choices, suggestedSessions } from "../training-choice";

type Selection = ReturnType<typeof choices>;
type Built = Omit<BlockProps, "id">;

const Row = ({
  name,
  meta,
  lead,
  onOpen,
}: {
  name: ReactNode;
  meta?: ReactNode;
  lead?: ReactNode;
  onOpen(): void;
}) => (
  <ListRow
    name={name}
    meta={meta}
    lead={lead}
    open={<button type="button" onClick={onOpen} />}
  />
);

export function planParts(drills: readonly number[]): PlanPart[] {
  return drills.flatMap((i) => {
    const drill = summaries[i];
    return drill ? [{ minutes: drill.minutes, name: drill.title }] : [];
  });
}

export function planBlock({
  data,
  staff,
  go,
  busy,
}: HomeProps): Built | undefined {
  const { plan } = data.practice;
  if (!plan?.drills.length) return;
  const parts = planParts(plan.drills);
  const line = {
    sign: <ListChecks />,
    name: staff ? "Group plan" : "My plan",
    fact: `${plan.minutes} min`,
  };
  const ready = canSave(draftOf(plan));
  return {
    paint: "steel",
    shut: line,
    opened: line,
    children: (
      <>
        <div className="hone-home__say">
          <Poster lines={[`${plan.minutes} min`]} cap={0.2} as="p" />
        </div>
        <PlanBar label="The time of each drill" parts={parts} />
        <ToScale label={staff ? "Group plan" : "My plan"} parts={parts} />
        <div className="hone-home__duo">
          <Button
            variant="primary"
            size="big"
            disabled={busy || !ready}
            onClick={() => go("skate")}
          >
            <Play aria-hidden /> {START_SESSION}
          </Button>
        </div>
        <Foot>
          <Actions>
            <Action sign={<Pencil />} onClick={() => go("plan")}>
              Edit plan
            </Action>
            <Action sign={<LayoutGrid />} onClick={() => go("sessions")}>
              Sessions
            </Action>
            {data.practice.shared.length > 0 && (
              <Action sign={<Share2 />} onClick={() => go("shared")}>
                Shared plans
              </Action>
            )}
            {!staff && (
              <Action sign={<History />} onClick={() => go("log")}>
                Log
              </Action>
            )}
          </Actions>
        </Foot>
      </>
    ),
  };
}

export function sessionsBlock(
  { data, staff, go }: HomeProps,
  selection: Selection,
): Built {
  const { shared, log } = data.practice;
  const line = {
    sign: <LayoutGrid />,
    name: "Sessions",
    fact: String(quickSessions.length),
  };
  return {
    paint: "steel",
    shut: line,
    opened: line,
    children: (
      <>
        <RowList label="Sessions" cells={{ last: true }}>
          {suggestedSessions(data, staff, selection).map(({ i, item }) => (
            <Row
              key={i}
              name={item.title}
              meta={`${item.setup.minutes} min, ${groupLabel(item.setup.people, item.setup.goalie)}, ${plural(item.drills.length, "drill")}`}
              onOpen={() => go("sessions", String(i))}
            />
          ))}
          {shared.length > 0 && (
            <Row
              name="Shared plans"
              meta={plural(shared.length, "plan")}
              onOpen={() => go("shared")}
            />
          )}
          {!staff && log[0] && (
            <Row
              name="Training log"
              meta={`${when(log[0].at, Date.now() / 1000)}, ${log[0].minutes} min`}
              onOpen={() => go("log")}
            />
          )}
        </RowList>
        <div className="hone-home__duo">
          <Button size="big" onClick={() => go("sessions")}>
            View all {quickSessions.length} <ArrowRight aria-hidden />
          </Button>
        </div>
      </>
    ),
  };
}

export function gamesBlock(props: HomeProps): Built | undefined {
  const { next, last } = props.data;
  const game = next ?? last;
  if (!game) return;
  const line = {
    sign: <Trophy />,
    name: "Games",
    fact: `${when(game.startsAt, Date.now() / 1000)}, ${game.title}`,
  };
  return {
    paint: "snow",
    shut: line,
    opened: line,
    children: <Games {...props} />,
  };
}

function Games({ data, staff }: HomeProps) {
  const { next, last, draft } = data;
  const [opened, setOpened] = useState<string>();
  const review =
    staff && data.hone && next && draft
      ? JSON.stringify([next.id, draft.revision, draft.evidenceVersion])
      : undefined;
  const scope = useSearch({ strict: false });
  const params = scopedSearch(scope, data.guildId, { team: data.team });
  const calendar = (
    <>
      <Calendar aria-hidden /> Calendar
    </>
  );
  return (
    <>
      <RowList label="Games" cells={{ last: true }}>
        {review && draft && (
          <ListRow
            name="Why these lines"
            meta={draftSummary(draft)}
            open={
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setOpened(review)}
              />
            }
          />
        )}
        {[next, last].map((g) =>
          g ? (
            <ListRow
              key={g.id}
              item={g.id}
              name={
                g === last
                  ? "Game report"
                  : (!staff && g.spot) || "Game details"
              }
              meta={`${when(g.startsAt, Date.now() / 1000)}, ${g.title}`}
              open={
                staff ? (
                  <Link
                    to="/apps/gameday/$gameId"
                    params={{ gameId: g.id }}
                    search={params}
                  />
                ) : (
                  <Link
                    to={playerPaths.game}
                    params={{ gameId: g.id }}
                    search={params}
                  />
                )
              }
            />
          ) : null,
        )}
      </RowList>
      <div className="hone-home__duo">
        {staff ? (
          <Link
            className="button button--secondary button--big"
            to="/apps/gameday/team/$view"
            params={{ view: "calendar" }}
            search={params}
          >
            {calendar}
          </Link>
        ) : (
          <Link
            className="button button--secondary button--big"
            to={playerPaths.schedule}
            search={params}
          >
            {calendar}
          </Link>
        )}
      </div>
      {review && opened === review && next && draft && (
        <DraftSheet
          draft={draft}
          team={data.plus ? data.team : undefined}
          opponent={next.title}
          next={next.id}
          roster={data.draftRoster}
          onClose={() => setOpened(undefined)}
        >
          <Link
            className="button button--primary"
            to="/apps/gameday/$gameId"
            params={{ gameId: next.id }}
            search={scopedSearch(scope, data.guildId, {
              team: data.team,
              tab: "lineup",
            })}
          >
            Open lineup
            <ArrowRight size={16} aria-hidden />
          </Link>
        </DraftSheet>
      )}
    </>
  );
}
