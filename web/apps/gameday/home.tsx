import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { type ComponentProps, type ComponentType, lazy, Suspense } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { CA_ONLY } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { levelOf } from "../../../src/shell/level";
import { Crest, clubCrest } from "../../brand";
import { ApiError, isRefusal } from "../../client";
import { mayPass } from "../../refusals";
import { Failed } from "../../shell/failed";
import { Missing } from "../../shell/missing";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { News } from "../../tour/news";
import { Empty, Failure, Pending } from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useTell } from "../frame";
import { readFailure, useHome, useToday } from "./data";
import { GameWeek } from "./day/game-week";
import {
  FailedGate,
  GateSign,
  LoadingGate,
  MissingGate,
  NoTeamsGate,
  OffGate,
} from "./day/gate";
import styles from "./day.css?url";
import { useOnline, type ViewProps } from "./gameday";
import { HomeGame } from "./home-game";
import type { Today } from "./ops";
import { RallyQueues } from "./queues";
import { useTeam } from "./team";

/** The way back from a game or a view that cannot open. */
export function ToHome({ team, big }: { team?: string; big?: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={big ? "er__btn" : "button button--secondary"}
      to="/apps/gameday"
      search={scopedSearch(search, guild, { team })}
    >
      {big ? "Next" : "Back to Next"}
    </Link>
  );
}

/** Closing what stands over Next leaves Next. */
export function useToNext(team: string) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  return () =>
    void navigate({
      to: "/apps/gameday",
      search: scopedSearch(search, guild, { team }),
    });
}

/** A game, a team or a view that is not there, under the team it was looked for in. */
export function Lost({
  what,
  team,
  home,
  loading = false,
}: {
  what?: ComponentProps<typeof Missing>["what"];
  team?: Today["teams"][number];
  /** The team that Next opens with. */
  home?: string;
  loading?: boolean;
}) {
  const { guild: guildId } = useWorkspace();
  useTell({ team: team && { ...team, guildId }, teamLoading: loading });
  return <Missing what={what} action={<ToHome big team={home} />} />;
}

/** Why Game Day will not open for this person, in one line. */
export const refusal = (error: ApiError) =>
  mayPass(error) ? error.message : CA_ONLY;

const CalendarUnread = lazy(() =>
  import("./views/calendar").then((view) => ({ default: view.CalendarUnread })),
);

/** A list that would not load: offline with Try again, or the Captains-only refusal.
 * The calendar keeps its head and its week, and says it where the days go. */
export function ListFailure({
  error,
  online,
  retry,
  what,
}: {
  error: Error | null;
  online: boolean;
  retry: () => void;
  /** The page's own thing: with it nothing older stands, so it takes the page. */
  what?: string;
}) {
  const calendar = useParams({ strict: false }).view === "calendar";
  if (error instanceof ApiError && error.status === 403)
    return <Empty>{refusal(error)}</Empty>;
  const failed = readFailure(error, online);
  if (calendar && !(error instanceof ApiError && error.status === 401))
    return (
      <Suspense fallback={<Pending />}>
        <CalendarUnread retry={retry} />
      </Suspense>
    );
  return what ? (
    <Failed
      scene="broke"
      what={what}
      error={error}
      online={online}
      retry={retry}
    />
  ) : (
    <Failure error={failed} retry={retry} />
  );
}

/** While its view loads, the head already has the title and colour it will keep. */
export type Over = {
  title: string;
  paint: (team: ViewProps["team"]) => Paint;
  View: ComponentType<ViewProps>;
};

/** Rally's first page: the game of today, else the next one, and the one thing to do now. */
export function Home({
  over,
}: {
  /** What stands over it, at an address of its own. */
  over?: Over;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const on = moduleOn(scope, "team");
  const online = useOnline();
  const list = useToday(guild);
  const { team, teams } = useTeam(list.data?.teams, guild, list.data?.timeZone);
  usePageDefaults({ guild, team: list.error ? undefined : team?.id });
  const home = useHome(guild, list.error ? undefined : team?.id, online);
  useTell({
    team: team && { ...team, guildId: guild },
    teamLoading: list.isLoading,
  });
  const toNext = useToNext(team?.id ?? "");
  const page = () => {
    if (!on) return <OffGate />;
    if (list.error || (!list.data && list.isPaused))
      return (
        <FailedGate
          error={list.error}
          online={online}
          retry={() => void list.refetch()}
        />
      );
    if (!list.data) return <LoadingGate />;
    if (!team)
      return teams.length ? (
        <MissingGate />
      ) : (
        <NoTeamsGate retry={() => void list.refetch()} />
      );
    if (home.error || (!home.data && home.isPaused))
      return (
        <FailedGate
          error={home.error}
          online={online}
          retry={() => void home.refetch()}
        />
      );
    if (!home.data) return <LoadingGate />;
    const { today } = home.data;
    return (
      <RallyQueues
        guild={guild}
        team={team.id}
        gameId={today?.id}
        identity={list.data}
        refresh={list.refetch}
      >
        {today ? (
          <HomeGame
            key={today.id}
            home={home.data}
            today={today}
            guild={guild}
            online={online}
          />
        ) : (
          <GameWeek
            key={team.id}
            home={home.data}
            guild={guild}
            online={online}
          />
        )}
        {!over && (
          <News
            app="rally"
            guild={guild}
            team={team.id}
            plus={levelOf(team) === "plus"}
          />
        )}
        {over && (
          <Suspense
            fallback={
              <Task
                title={over.title}
                paint={over.paint(team)}
                onClose={toNext}
              >
                <Pending />
              </Task>
            }
          >
            <over.View
              key={team.id}
              team={team}
              guild={guild}
              today={list.data}
            />
          </Suspense>
        )}
      </RallyQueues>
    );
  };
  return (
    <div className="rally-day">
      <Styles href={styles} />
      <GateSign
        value={team && <Crest team={clubCrest(team)} size={32} decorative />}
      >
        {page()}
      </GateSign>
    </div>
  );
}
