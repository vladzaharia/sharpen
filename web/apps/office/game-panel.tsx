import { notifyManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  CalendarX,
  ClipboardPen,
  Pencil,
  RefreshCw,
  RotateCcw,
  Rows3,
  ShieldHalf,
  Target,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, ConfirmDialog, Group, toast } from "../../../packages/ui/src";
import {
  LEAGUE_CHECK_AGAIN,
  LEAGUE_CHECKING_AGAIN,
  LEAGUE_SCORE,
  NO_REPLY,
  resultAction,
} from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { restorable } from "../../../src/team/restorable";
import { ApiError, get, workspaceKey } from "../../client";
import { useSessionClock, withServerClock } from "../../session-clock";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { nameTabOver } from "../../shell/tab";
import { calledOffKey, dayLabel, stamp } from "../../team/format";
import { headcountOf } from "../../team/game-roster";
import { gameSearch, useScheduleWrite } from "../../team/schedule";
import { useTourPlan } from "../../tour/context";
import { usePageChange } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { SHARED } from "../page-actions";
import css from "./game.css?url";
import { GameFace } from "./game-face";
import { EditGame, ScorePane } from "./game-forms";
import { GameGoals } from "./game-goals";
import { LineupView, PeopleByAnswer, Ticks } from "./game-people";
import { GamePosts } from "./game-posts";
import { GameLine } from "./game-row";
import { noun, type OpenGame, opponentOf, started } from "./games-list";
import { OfficePane } from "./parts/office-pane";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { tellsLine } from "./told";

/** One game, beside the list it was opened from. */
export function GamePanel({ id }: { id: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-game", id],
    queryFn: ({ signal }) =>
      get<OpenGame>("/api/team/game", {
        guild,
        values: { id },
        signal,
      }).then(withServerClock),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const { data, refetch } = query;
  // The list that it was opened from knows its name already.
  const client = useQueryClient();
  const onList = () =>
    client
      .getQueriesData<{ games?: OpenGame[] }>({
        queryKey: [...workspaceKey(guild), "team-games"],
      })
      .flatMap(([, read]) => read?.games ?? [])
      .find((game) => game.id === id);
  const listed = useSyncExternalStore(
    (changed) =>
      client.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
    onList,
    onList,
  );
  const scheduled = data?.status === "scheduled";
  const now = useSessionClock(
    scheduled ? [{ startsAt: data.starts_at, endsAt: data.ends_at }] : [],
    data?.timeZone,
    data?.serverClock,
    scheduled,
  );
  // A game left open through puck drop needs a fresh result grant from the server.
  const before = scheduled && !started(data.starts_at, now);
  const waiting = useRef(false);
  useEffect(() => {
    if (!before && scheduled && waiting.current) void refetch();
    waiting.current = before;
  }, [before, refetch, scheduled]);
  const close = () =>
    void navigate({
      to: "/games",
      search: gameSearch(search, guild),
      resetScroll: false,
    });
  const gone = query.error instanceof ApiError && query.error.status === 404;
  const right = data?.guildId === guild && data.id === id;
  // A closed game gives the focus back to its row, unless it went elsewhere.
  useEffect(
    () => () => {
      focusSoon(() => {
        const now = document.activeElement;
        // The shell may have given the arriving list's heading the focus first: nobody chose that.
        const nowhere = now === document.body || now?.id === "shell-heading";
        if (!nowhere && !now?.closest("[data-leaving]")) return;
        const list = document.querySelector<HTMLElement>(".office-games__list");
        const link = list?.querySelector(`a[href*="/games/${CSS.escape(id)}"]`);
        return link?.closest("tr") ?? list;
      });
    },
    [id],
  );
  return (
    <>
      <Styles href={css} />
      {data && right ? (
        <Game
          data={data}
          now={now}
          reread={async () => (await refetch()).data}
          close={close}
        />
      ) : (
        <OfficePane
          {...SHARED}
          title={
            listed && !gone
              ? listed.kind === "practice"
                ? "Practice"
                : opponentOf(listed)
              : query.isPending
                ? "\u00a0"
                : gone
                  ? "Game not found"
                  : "Game"
          }
          onClose={close}
          className="office-game"
        >
          {query.isPending ? (
            <LoadingRows what="the game" />
          ) : gone ? (
            <EmptyPage
              sign={<Sign of="games" />}
              action={<Button onClick={close}>All games</Button>}
            />
          ) : (
            <FailedRead
              what="the game"
              error={query.error}
              retry={() => void refetch()}
            />
          )}
        </OfficePane>
      )}
    </>
  );
}

/** Focus after the pane that comes has placed its own on its title. */
const focusSoon = (find: () => HTMLElement | null | undefined) =>
  requestAnimationFrame(() =>
    setTimeout(() => find()?.focus({ preventScroll: true })),
  );

/** The tab names the open game, the home team last when it is away, and the list again after. */
function useGameTab(game: string) {
  useEffect(() => nameTabOver(`${game} · ${APP_NAMES.dashboard}`), [game]);
}

type Dialog = "edit" | "result" | "cancel" | "restore" | "delete";

function Game({
  data,
  now,
  reread,
  close,
}: {
  data: OpenGame;
  now: number;
  reread: () => Promise<OpenGame | undefined>;
  close: () => void;
}) {
  const { guild } = useWorkspace();
  const change = usePageChange();
  const search = useSearch({ strict: false });
  useTourPlan("officeGames", {
    subject: data.id,
    steps:
      data.status === "scheduled" && now <= data.ends_at
        ? ["office-game-facts"]
        : [],
    offer: false,
  });
  const write = useScheduleWrite(guild, data.csrf, "team-game");
  const [dialog, setDialog] = useState<Dialog | undefined>(
    search.action === "result" ? "result" : undefined,
  );
  const off = calledOffKey(data.status);
  const practice = data.kind === "practice";
  const what = noun(data.kind);
  const canRestore = !data.seasonDeleted && restorable(data);
  const live = !data.seasonDeleted && !off && data.status !== "final";
  const mayEnter =
    !data.seasonDeleted &&
    data.mayEnterResult &&
    !off &&
    !practice &&
    (data.goals_for !== null || started(data.starts_at, now));
  const checkable = !data.seasonDeleted && data.checkable;
  // A called-off game and a practice have no result to show.
  const goals = !off && !practice ? (data.resultInfo.goalRows ?? []) : [];
  const fromLeague = data.result_source === "league" && !!data.resultInfo.score;
  const hasLineup =
    Boolean(data.lineup) ||
    (data.counts.lineupEnabled !== false && !off && data.status !== "final");
  const played = data.status === "final" || now > data.ends_at;
  const title = practice ? "Practice" : opponentOf(data);
  const team = data.team?.name ?? "Team";
  useGameTab(
    practice
      ? `${team} practice`
      : data.home === 0
        ? `${title} vs ${team}`
        : `${team} vs ${title}`,
  );
  const day = dayLabel(
    data.starts_at,
    Date.now() / 1000,
    data.timeZone,
  ).replaceAll(" ", "\u00a0");
  const act = (
    payload: { action: string; key?: string },
    done: string,
    asked = true,
  ) => {
    const scope = `${guild}:game:${data.id}:${payload.key ?? payload.action}`;
    write.mutate(
      { id: data.id, ...payload },
      {
        onSuccess: () => {
          if (asked) setDialog(undefined);
          toast(done, asked ? "success" : "neutral", scope);
          if (payload.action === "game-delete") close();
        },
        onError: (error) => {
          if (!asked) toast(error.message, "error", scope);
        },
      },
    );
  };
  const ask = (next: Dialog) => {
    write.reset();
    setDialog(next);
  };
  // The line that opened a step takes the focus again on the way back.
  const opened = useRef<string>(undefined);
  const layer = (part: string, line: string) => {
    opened.current = line;
    change({ part, line: undefined });
  };
  const { part } = search;
  useEffect(() => {
    const line = opened.current;
    if (part || !line) return;
    opened.current = undefined;
    focusSoon(() =>
      [...document.querySelectorAll<HTMLElement>(".office-game__line")].find(
        (row) => row.querySelector("b")?.textContent === line,
      ),
    );
  }, [part]);
  // The list beside a past game turns to Played, once: its switch stays the reader's.
  const turned = useRef<string>(undefined);
  const past = now > data.ends_at;
  useEffect(() => {
    if (turned.current === data.id) return;
    turned.current = data.id;
    if (past && search.range !== "past")
      change({ range: "past", page: undefined }, true);
  }, [data.id, past, search.range, change]);
  const back = () => change({ part: undefined, line: undefined }, true);
  // Called off or played while its form is open: the form stays and says why.
  if (dialog === "edit")
    return (
      <EditGame
        data={data}
        reread={reread}
        onClose={() => setDialog(undefined)}
      />
    );
  if (dialog === "result" && mayEnter)
    return (
      <ScorePane
        data={data}
        onClose={() => {
          setDialog(undefined);
          if (search.action) change({ action: undefined }, true);
        }}
      />
    );
  const inner = (name: string, children: React.ReactNode, fact = team) => (
    <OfficePane
      {...SHARED}
      key={name}
      title={name}
      fact={fact}
      onClose={back}
      className="office-game"
    >
      {children}
    </OfficePane>
  );
  if (search.part === "roster")
    return inner(
      played ? "Who played" : "Who's in",
      <PeopleByAnswer data={data} />,
    );
  if (search.part === "lineup" && data.lineup)
    return inner(
      "Lineup",
      <LineupView
        lineup={data.lineup}
        roster={data.roster}
        choice={search.line}
        choose={(line) => change({ part: "lineup", line }, true)}
      />,
    );
  if (search.part === "goals" && goals.length)
    return inner(
      "Goals",
      <GameGoals data={data} now={now} />,
      `${title}, ${day}`,
    );
  const { counts, roster } = data;
  const heads = headcountOf(roster, counts);
  const others = [
    [heads.waitlist, "waiting"],
    [heads.maybe, "maybe"],
    [heads.out, "out"],
    [heads.noReply, NO_REPLY.toLowerCase()],
  ]
    .filter(([count]) => count)
    .map(([count, word]) => `${count} ${word}`)
    .join(", ");
  const goalies = roster
    .filter((row) => row.answer === "in" && row.position === "G")
    .map((row) => row.name);
  const seats = counts.skaters;
  const scheduled = data.posts.filter(
    (post) => post.state === "planned",
  ).length;
  const facing = practice ? `${team} practice` : `${team} vs ${title}`;
  const start = stamp(data.starts_at, Date.now() / 1000, data.timeZone);
  const confirm = { busy: write.isPending, error: write.error };
  return (
    <OfficePane
      {...SHARED}
      key="game"
      title={title}
      fact={`${team}, ${day}`}
      onClose={close}
      className="office-game"
      footer={
        canRestore ? (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => ask("restore")}
          >
            <RotateCcw aria-hidden />
            Restore {what}
          </Button>
        ) : mayEnter && data.goals_for === null ? (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => ask("result")}
          >
            <ClipboardPen aria-hidden />
            {resultAction(false)}
          </Button>
        ) : undefined
      }
    >
      <GameFace data={data} now={now} />
      <Group
        heading="h3"
        name={played ? "Played" : "Who's in"}
        none={roster.length === 0 && "Nobody on the roster"}
        className="office-game__group"
      >
        {roster.length > 0 && !played && seats.max !== null && (
          <Ticks label="Skaters" filled={seats.in} capacity={seats.max} />
        )}
        <ul
          className="office-game__lines"
          aria-label={played ? "Played" : "Who's in"}
        >
          {roster.length > 0 && (
            <GameLine
              icon={Users}
              name={played ? "Who played" : "Skaters"}
              line={played ? undefined : others}
              end={
                played
                  ? counts.in
                  : seats.max === null
                    ? seats.in
                    : `${seats.in} of ${seats.max}`
              }
              opens
              onClick={() => layer("roster", played ? "Who played" : "Skaters")}
            />
          )}
          {roster.length > 0 && !played && (
            <GameLine
              icon={ShieldHalf}
              name={goalies.length > 1 ? "Goalies" : "Goalie"}
              end={
                goalies.length ? (
                  goalies.join(", ")
                ) : counts.hasGoalie ? (
                  counts.goalies.in
                ) : (
                  <b data-tone={live ? "danger" : undefined}>None</b>
                )
              }
            />
          )}
          {hasLineup &&
            (data.lineup ? (
              <GameLine
                icon={Rows3}
                name="Lineup"
                opens
                onClick={() => layer("lineup", "Lineup")}
              />
            ) : (
              <GameLine icon={Rows3} name="Lineup" end="None yet" />
            ))}
          {goals.length > 0 && (
            <GameLine
              icon={Target}
              name="Goals"
              end={goals.length}
              opens
              onClick={() => layer("goals", "Goals")}
            />
          )}
        </ul>
      </Group>
      <GamePosts
        data={data}
        now={now}
        busy={write.isPending}
        retry={(key) => act({ action: "post-retry", key }, "Retrying.", false)}
      />
      {data.seasonDeleted ? (
        <p className="office-game__gone">
          <span>
            The {data.season ? `${data.season} ` : ""}season is deleted
          </span>
          <Link
            className="button"
            to="/league"
            search={{ guild: search.guild, part: "seasons" }}
          >
            Seasons
          </Link>
        </p>
      ) : (
        (live ||
          checkable ||
          fromLeague ||
          data.deletable ||
          (mayEnter && data.goals_for !== null)) && (
          <Group
            heading="h3"
            name={practice ? "Practice" : "Game"}
            className="office-game__group"
          >
            <ul
              className="office-game__lines"
              aria-label={practice ? "Practice" : "Game"}
            >
              {live && (
                <GameLine
                  icon={Pencil}
                  name="Edit"
                  disabled={write.isPending}
                  onClick={() => ask("edit")}
                />
              )}
              {mayEnter && data.goals_for !== null && (
                <GameLine
                  icon={ClipboardPen}
                  name={resultAction(true)}
                  disabled={write.isPending}
                  onClick={() => ask("result")}
                />
              )}
              {fromLeague && <GameLine icon={Trophy} name={LEAGUE_SCORE} />}
              {checkable && (
                <GameLine
                  icon={RefreshCw}
                  name={LEAGUE_CHECK_AGAIN}
                  disabled={write.isPending || data.checkedToday}
                  onClick={() =>
                    act(
                      { action: "game-check-again" },
                      LEAGUE_CHECKING_AGAIN,
                      false,
                    )
                  }
                />
              )}
              {live && (
                <GameLine
                  icon={CalendarX}
                  tone="danger"
                  name={`Cancel ${what}`}
                  disabled={write.isPending}
                  onClick={() => ask("cancel")}
                />
              )}
              {data.deletable && (
                <GameLine
                  icon={Trash2}
                  tone="danger"
                  name={`Delete ${what}`}
                  disabled={write.isPending}
                  onClick={() => ask("delete")}
                />
              )}
            </ul>
          </Group>
        )
      )}
      {dialog === "restore" && canRestore && (
        <ConfirmDialog
          {...confirm}
          title={`Restore ${facing}?`}
          confirm={`Restore ${what}`}
          cancel={off === "postponed" ? "Keep postponed" : "Keep cancelled"}
          onClose={() => setDialog(undefined)}
          onConfirm={() =>
            act(
              { action: "game-restore" },
              practice ? "Practice restored." : "Game restored.",
            )
          }
        >
          <p>{start}</p>
          <p>Who's in opens again with the answers kept.</p>
        </ConfirmDialog>
      )}
      {dialog === "cancel" && live && (
        <ConfirmDialog
          {...confirm}
          title={`Cancel ${facing}?`}
          confirm={`Cancel ${what}`}
          cancel={`Keep ${what}`}
          tone="danger"
          onClose={() => setDialog(undefined)}
          onConfirm={() =>
            act(
              { action: "game-cancel" },
              practice ? "Practice cancelled." : "Game cancelled.",
            )
          }
        >
          <p>{start}</p>
          {data.toldCancel && <p>{tellsLine(data.toldCancel, true)}</p>}
          {scheduled > 0 && (
            <p>
              {`${scheduled} scheduled ${scheduled === 1 ? "post stops" : "posts stop"}.`}
            </p>
          )}
        </ConfirmDialog>
      )}
      {dialog === "delete" && data.deletable && (
        <ConfirmDialog
          {...confirm}
          title={`Delete ${facing}?`}
          confirm={`Delete ${what}`}
          cancel={`Keep ${what}`}
          tone="danger"
          onClose={() => setDialog(undefined)}
          onConfirm={() =>
            act(
              { action: "game-delete" },
              practice ? "Practice deleted." : "Game deleted.",
            )
          }
        >
          <p>{start}</p>
        </ConfirmDialog>
      )}
    </OfficePane>
  );
}
