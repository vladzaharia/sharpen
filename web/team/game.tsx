import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import {
  ChevronLeft,
  ClipboardPen,
  Pencil,
  RefreshCw,
  Star,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  counted,
  LEAGUE_CHECK_AGAIN,
  LEAGUE_CHECKING_AGAIN,
  OPEN_IN_DISCORD,
  OPPONENT_FALLBACK,
  RESULT_SAVE,
  RESULT_SAVED,
  resultAction,
} from "../../src/copy";
import { APP_NAMES } from "../../src/core/app-names";
import {
  gameSheet,
  publicRinkPath,
  rinkGuideFor,
} from "../../src/core/rink-guides";
import type { readGame } from "../../src/team/games";
import { restorable } from "../../src/team/restorable";
import { type Fact, GameHero, gameMatchup } from "../brand";
import { ApiError, appHref, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { ListRow, PageActions, RowList } from "../list";
import { useOwnProfilePath } from "../own-profile";
import { RowMenuItem } from "../row-menu";
import { useSessionClock, withServerClock } from "../session-clock";
import { useTourPlan } from "../tour/context";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Form,
  Modal,
  Notice,
  Panel,
  Pending,
  StatusBadge,
  toast,
} from "../ui";
import { usePageChange } from "../use-page-search";
import { scopedSearch, useWorkspace } from "../workspace";
import { calledOffKey, dayLabel, stamp } from "./format";
import { EditGameForm, type ScheduleError } from "./game-form";
import { LineupEmpty, LineupSheet, WhosIn } from "./game-roster";
import {
  ResultFields,
  readResult,
  resultDefaults,
  resultProblem,
} from "./result-form";
import { gameSearch, ScheduleStyles, useScheduleWrite } from "./schedule";
import { Segmented } from "./segmented";

type Game = ReturnType<typeof readGame> & {
  opponentLogo: string | null;
  timeZone: string;
  csrf: string;
  guildId: string;
};

const KINDS: Record<string, string> = {
  game: "Game",
  playoff: "Playoff",
  scrimmage: "Scrimmage",
  practice: "Practice",
};

export function GamePage() {
  const { gameId } = useParams({ from: "/games/$gameId" });
  const { guild, manager } = useWorkspace();
  const search = useSearch({ strict: false });
  const mine = useOwnProfilePath(guild);
  const query = useQuery({
    enabled: manager,
    queryKey: [...workspaceKey(guild), "team-game", gameId],
    queryFn: ({ signal }) =>
      get<Game>("/api/team/game", {
        guild,
        values: { id: gameId },
        signal,
      }).then(withServerClock),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const start = query.data?.starts_at;
  const scheduled = query.data?.status === "scheduled";
  const now = useSessionClock(
    scheduled && query.data
      ? [{ startsAt: query.data.starts_at, endsAt: query.data.ends_at }]
      : [],
    query.data?.timeZone,
    query.data?.serverClock,
    scheduled,
  );
  // A page left open through puck drop needs a fresh result grant from the server.
  const { refetch } = query;
  const before = scheduled && start !== undefined && !started(start, now);
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (!before && scheduled && waiting.current === gameId) void refetch();
    waiting.current = before ? gameId : null;
  }, [before, gameId, refetch, scheduled]);
  if (!manager)
    return (
      <QueryFailure
        error={new ApiError("Only a manager can view games.", 403)}
        action={
          <Link
            className="button"
            to={mine}
            search={scopedSearch(search, guild)}
          >
            My profile
          </Link>
        }
      />
    );
  if (query.isPending)
    return (
      <div className="app-content">
        <Pending page />
      </div>
    );
  if (query.isError && query.data === undefined)
    return (
      <div className="app-content">
        <QueryFailure
          error={query.error}
          retry={() => void query.refetch()}
          action={
            <Link
              className="button"
              to="/games"
              search={gameSearch(search, guild)}
            >
              Games
            </Link>
          }
        />
      </div>
    );
  return (
    <QueryContent query={query}>
      {(data) =>
        data.guildId === guild && data.id === gameId ? (
          <GameView key={data.id} data={data} now={now} />
        ) : (
          <QueryFailure
            error={new Error("Game changed.")}
            retry={() => void query.refetch()}
          />
        )
      }
    </QueryContent>
  );
}

/** Whether a game has begun, by the one reading of the clock the page holds. */
export const started = (startsAt: number, now: number) => startsAt <= now;

const opponentName = (data: Game) =>
  data.opponentTeam?.name ||
  data.opponent ||
  (data.kind === "practice" ? "practice" : OPPONENT_FALLBACK);

function GameView({ data, now }: { data: Game; now: number }) {
  const { guild } = useWorkspace();
  const change = usePageChange();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const list = gameSearch(search, guild);
  useTourPlan("officeGames", {
    subject: data.id,
    steps:
      data.status === "scheduled" && now <= data.ends_at
        ? ["office-game-facts"]
        : [],
    offer: false,
  });
  const write = useScheduleWrite(guild, data.csrf, "team-game");
  const [dialog, setDialog] = useState<
    "edit" | "cancel" | "restore" | "result"
  >();
  const calledOffStatus = calledOffKey(data.status);
  const cancelled = calledOffStatus !== null;
  const postponed = data.status === "postponed";
  const canRestore = !data.seasonDeleted && restorable(data);
  const live = !data.seasonDeleted && !cancelled && data.status !== "final";
  const mayEnter =
    !data.seasonDeleted &&
    data.mayEnterResult &&
    !cancelled &&
    data.kind !== "practice" &&
    (data.goals_for !== null || started(data.starts_at, now));
  // A called-off game and a practice have no result to show.
  const scored = !cancelled && data.kind !== "practice";
  const goals = scored ? (data.resultInfo.goals ?? []) : [];
  const teamName = data.team?.name ?? "Team";
  const title =
    data.kind === "practice"
      ? `${teamName} practice`
      : data.home === 0
        ? `${opponentName(data)} vs ${teamName}`
        : `${teamName} vs ${opponentName(data)}`;
  const heading = `${dayLabel(data.starts_at, data.timeZone)} ${
    data.kind === "practice" ? "practice" : `vs ${opponentName(data)}`
  }`;
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · ${APP_NAMES.dashboard}`;
    return () => {
      document.title = previous;
    };
  }, [title]);
  const scheduled = data.posts.filter(
    (post) => post.state === "planned" && post.key !== "result",
  ).length;
  // A cancelled game lists what was posted; what was only planned is gone.
  const visible = cancelled
    ? data.posts.filter((post) => post.state !== "planned")
    : data.posts;
  const hasLineup =
    Boolean(data.lineup) ||
    (data.counts.lineupEnabled !== false &&
      !cancelled &&
      data.status !== "final");
  const failed = visible.filter((post) => post.state === "failed").length;
  const views = [
    { id: "roster", label: "Who's in" },
    ...(hasLineup ? [{ id: "lineup", label: "Lineup" }] : []),
    ...(goals.length ? [{ id: "goals", label: "Goals" }] : []),
    { id: "posts", label: "Posts" },
  ];
  const part = views.some((view) => view.id === search.part)
    ? search.part
    : goals.length
      ? "goals"
      : "roster";
  const checkable = !data.seasonDeleted && data.checkable;
  const cardPosted = data.posts.some(
    (post) => post.key !== "result" && post.state === "posted",
  );
  const feedback = `${guild}:game:${data.id}`;
  const act = (
    payload: { action: string; key?: string },
    done: string,
    close = true,
  ) => {
    const scope = `${feedback}:${payload.key ?? payload.action}`;
    write.mutate(
      { id: data.id, ...payload },
      {
        onSuccess: () => {
          if (close) setDialog(undefined);
          toast(done, close ? "success" : "neutral", scope);
        },
        onError: (error) => {
          if (!close) toast(error.message, "error", scope);
        },
      },
    );
  };
  const check = () =>
    act({ action: "game-check-again" }, LEAGUE_CHECKING_AGAIN, false);
  const open = (next: NonNullable<typeof dialog>) => {
    write.reset();
    setDialog(next);
  };
  const note = [
    data.kind === "scrimmage" || data.kind === "playoff"
      ? KINDS[data.kind]
      : null,
    data.season,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <ScheduleStyles />
      <div data-tour="office-game-facts" data-tour-control=".sport-reading">
        <GameSummary data={data} cancelled={cancelled} now={now} />
      </div>
      <div className="app-content game-work">
        <div className="game-toolbar">
          <div className="game-origin">
            <Link className="button button--quiet" to="/games" search={list}>
              <ChevronLeft size={16} aria-hidden /> Games
            </Link>
            {note && <strong>{note}</strong>}
            {failed > 0 && (
              <Link
                className="button button--quiet game-post-jump"
                to="/games/$gameId"
                params={{ gameId: data.id }}
                search={{ ...list, part: "posts" }}
                hash="game-posts"
              >
                <Badge tone="error">{counted(failed, "failed post")}</Badge>
              </Link>
            )}
          </div>
          <div className="actions">
            <PageActions
              menuLabel="Game actions"
              primary={
                mayEnter ? (
                  <Button
                    variant="primary"
                    disabled={write.isPending}
                    onClick={() => open("result")}
                  >
                    <ClipboardPen size={16} aria-hidden />
                    {resultAction(data.goals_for !== null)}
                  </Button>
                ) : live ? (
                  <Button
                    variant="primary"
                    disabled={write.isPending}
                    onClick={() => open("edit")}
                  >
                    <Pencil size={16} aria-hidden />
                    Edit
                  </Button>
                ) : canRestore ? (
                  <Button
                    variant="primary"
                    disabled={write.isPending}
                    onClick={() => open("restore")}
                  >
                    Restore game
                  </Button>
                ) : checkable ? (
                  <Button
                    variant="primary"
                    disabled={write.isPending || data.checkedToday}
                    onClick={check}
                  >
                    <RefreshCw size={16} aria-hidden />
                    {LEAGUE_CHECK_AGAIN}
                  </Button>
                ) : null
              }
            >
              {mayEnter && live && (
                <RowMenuItem
                  disabled={write.isPending}
                  onClick={() => open("edit")}
                >
                  Edit
                </RowMenuItem>
              )}
              {checkable && mayEnter && (
                <RowMenuItem
                  disabled={write.isPending || data.checkedToday}
                  onClick={check}
                >
                  {LEAGUE_CHECK_AGAIN}
                </RowMenuItem>
              )}
              {live && (
                <RowMenuItem
                  destructive
                  disabled={write.isPending}
                  onClick={() => open("cancel")}
                >
                  Cancel game
                </RowMenuItem>
              )}
            </PageActions>
          </div>
        </div>
        <div className="game-areas">
          <Segmented label="Game details" hideLabel fill>
            {views.map(({ id, label }) => (
              <Button
                key={id}
                aria-pressed={part === id}
                aria-label={label}
                aria-description={
                  id === "posts" && failed ? `${failed} failed` : undefined
                }
                onClick={() =>
                  void navigate({
                    to: "/games/$gameId",
                    params: { gameId: data.id },
                    search: { ...list, part: id },
                    resetScroll: false,
                  })
                }
              >
                {label}
                {id === "posts" && failed > 0 && (
                  <Badge tone="error">{failed}</Badge>
                )}
              </Button>
            ))}
          </Segmented>
        </div>
        <div className="game-panels" data-part={part}>
          <WhosIn roster={data.roster} counts={data.counts} open={live} />
          <div className="game-side">
            {data.lineup ? (
              <LineupSheet
                lineup={data.lineup}
                roster={data.roster}
                selection={{
                  line: search.line,
                  choose: (line) => change({ part: "lineup", line }),
                }}
              />
            ) : cancelled || data.status === "final" ? null : (
              <LineupEmpty />
            )}
            {goals.length > 0 && (
              <Panel title="Goals" className="game-goal-panel">
                <ol className="game-goals">
                  {goals.map((line, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: goal lines repeat and keep the sheet's order
                    <li key={index}>{line}</li>
                  ))}
                </ol>
              </Panel>
            )}
            <div id="game-posts" className="game-post-panel" tabIndex={-1}>
              <Panel title="Posts">
                {visible.length === 0 ? (
                  <Empty>No posts.</Empty>
                ) : (
                  <RowList label="Posts" cells={{ badge: true, action: true }}>
                    {visible.map((post) => (
                      <ListRow
                        key={post.key}
                        name={post.label}
                        meta={
                          post.state === "failed" && post.error
                            ? post.error
                            : post.at === null
                              ? "After final"
                              : stamp(post.at, data.timeZone)
                        }
                        badge={
                          post.state === "failed" ? (
                            <StatusBadge status="post-failed" />
                          ) : post.state === "retrying" ? (
                            <StatusBadge status="retrying" />
                          ) : null
                        }
                        action={
                          post.state === "failed" &&
                          post.retryable &&
                          !cancelled &&
                          !data.seasonDeleted &&
                          (post.key === "result" || data.ends_at > now) ? (
                            <Button
                              variant="primary"
                              disabled={write.isPending}
                              onClick={() =>
                                act(
                                  { action: "post-retry", key: post.key },
                                  "Retrying.",
                                  false,
                                )
                              }
                            >
                              Try again
                            </Button>
                          ) : post.state === "posted" &&
                            post.channelId &&
                            post.messageId ? (
                            <a
                              className="button"
                              href={`https://discord.com/channels/${data.guildId}/${post.channelId}/${post.messageId}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {OPEN_IN_DISCORD}
                            </a>
                          ) : null
                        }
                      />
                    ))}
                  </RowList>
                )}
              </Panel>
            </div>
          </div>
        </div>
      </div>
      {dialog === "result" && mayEnter && (
        <ResultModal data={data} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "edit" && live && (
        <EditGame
          data={data}
          heading={heading}
          onClose={() => setDialog(undefined)}
          onDeleted={() => {
            toast("Game deleted.");
            void navigate({ to: "/games", search: list });
          }}
        />
      )}
      {dialog === "restore" && canRestore && (
        <ConfirmDialog
          title={`Restore ${title}?`}
          confirm="Restore game"
          cancel={postponed ? "Keep postponed" : "Keep cancelled"}
          busy={write.isPending}
          error={write.error}
          onClose={() => setDialog(undefined)}
          onConfirm={() => act({ action: "game-restore" }, "Game restored.")}
        >
          <p>{stamp(data.starts_at, data.timeZone)}</p>
          <p>Who's in opens again with the answers kept.</p>
        </ConfirmDialog>
      )}
      {dialog === "cancel" && live && (
        <ConfirmDialog
          title={`Cancel ${title}?`}
          confirm="Cancel game"
          cancel="Keep game"
          tone="danger"
          busy={write.isPending}
          error={write.error}
          onClose={() => setDialog(undefined)}
          onConfirm={() => act({ action: "game-cancel" }, "Game cancelled.")}
        >
          <p>{stamp(data.starts_at, data.timeZone)}</p>
          {(cardPosted || scheduled > 0) && (
            <p>
              {cardPosted && "Who's in is marked Cancelled. "}
              {scheduled > 0 &&
                `${scheduled} scheduled ${scheduled === 1 ? "post stops" : "posts stop"}.`}
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

/** Both crests with the time or the final score, and the date, rink, locker room and jersey under them. */
export function GameSummary({
  data,
  cancelled = false,
  now = Math.floor(Date.now() / 1000),
}: {
  data: Game;
  cancelled?: boolean;
  now?: number;
}) {
  const us = {
    name: data.team?.name ?? "Team",
    colour: data.colours?.team,
    logoUrl: data.team?.logo_emoji_id
      ? `/team-logos/${data.team.logo_emoji_id}.png`
      : null,
  };
  const them = {
    name: opponentName(data),
    colour: data.colours?.opponent,
    logoUrl: data.opponentTeam?.logo_emoji_id
      ? `/team-logos/${data.opponentTeam.logo_emoji_id}.png`
      : data.opponentLogo,
  };
  const practice = data.kind === "practice";
  const calledOff =
    calledOffKey(data.status) ?? (cancelled ? "cancelled" : null);
  const facts: Fact[] = [];
  const guide = rinkGuideFor(data.rink);
  if (data.resultInfo.mvp && !calledOff && !practice)
    facts.push({ icon: Star, text: `MVP ${data.resultInfo.mvp}` });
  const matchup = gameMatchup({
    team: us,
    opponent: practice ? null : them,
    home: data.home == null ? null : data.home === 1,
    status: calledOff ?? data.status,
    result: {
      goalsFor: data.goals_for,
      goalsAgainst: data.goals_against,
      decidedIn: data.decided_in,
      unofficial: data.resultInfo.score?.unofficial,
    },
  });
  return (
    <GameHero
      {...matchup}
      startsAt={data.starts_at}
      endsAt={data.ends_at}
      now={now}
      timeZone={data.timeZone}
      rink={data.rink}
      rinkAction={
        guide && (
          <a
            className="game-rink-guide"
            href={appHref(
              publicRinkPath(guide.id, gameSheet(guide, data.rink)),
            )}
            rel="noreferrer"
            aria-label={`Rink guide, ${data.rink.trim()}`}
          >
            {data.rink.trim()}
          </a>
        )
      }
      lockerRoom={data.locker_room}
      jersey={data.jersey}
      keepGear
      facts={facts}
      under={
        matchup.state === "scheduled" && data.previous_starts_at !== null
          ? `Moved from ${stamp(data.previous_starts_at, data.timeZone)}`
          : undefined
      }
    />
  );
}

/** Only when this manager has a current result grant for the game. */
function ResultModal({ data, onClose }: { data: Game; onClose: () => void }) {
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data.csrf, "team-game");
  const [invalid, setInvalid] =
    useState<ReturnType<typeof resultProblem>>(null);
  const field = write.error instanceof ApiError ? write.error.field : undefined;
  const problem =
    invalid ??
    (write.error &&
    (field === "goalsFor" || field === "goalsAgainst" || field === "decidedIn")
      ? { field, message: write.error.message }
      : null);
  return (
    <Modal
      className="office-result-dialog"
      title={resultAction(data.goals_for !== null)}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <>
          <Button disabled={write.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="enter-result"
            variant="primary"
            disabled={write.isPending}
          >
            {RESULT_SAVE}
          </Button>
        </>
      }
    >
      <Form
        id="enter-result"
        aria-busy={write.isPending}
        className="stack"
        onChange={() => {
          if (invalid) setInvalid(null);
          if (write.error) write.reset();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const next = readResult(new FormData(event.currentTarget));
          const wrong = resultProblem(next);
          setInvalid(wrong);
          if (wrong) return;
          write.mutate(
            {
              action: "result-enter",
              id: data.id,
              ...next,
            },
            {
              onSuccess: () => {
                toast(RESULT_SAVED);
                onClose();
              },
            },
          );
        }}
      >
        {write.error && !problem && (
          <Notice tone="error">{write.error.message}</Notice>
        )}
        <ResultFields
          errors={problem ? { [problem.field]: problem.message } : undefined}
          us={data.team?.name ?? "Our goals"}
          them={opponentName(data)}
          values={resultDefaults({
            goalsFor: data.goals_for,
            goalsAgainst: data.goals_against,
            decidedIn: data.decided_in,
          })}
        />
      </Form>
    </Modal>
  );
}

function EditGame({
  data,
  heading,
  onClose,
  onDeleted,
}: {
  data: Game;
  heading: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data.csrf, "team-game");
  const remove = useScheduleWrite(guild, data.csrf, "team-game");
  const [confirming, setConfirming] = useState(false);
  const length = Math.round((data.ends_at - data.starts_at) / 60);
  return (
    <Modal
      className="office-game-dialog"
      title={heading}
      onClose={onClose}
      busy={write.isPending || remove.isPending}
      footer={
        <>
          {data.deletable && (
            <Button
              variant="quiet"
              disabled={write.isPending}
              onClick={() => setConfirming(true)}
            >
              Delete game
            </Button>
          )}
          {!data.deletable && (
            <Button disabled={write.isPending} onClick={onClose}>
              Cancel
            </Button>
          )}
          <Button
            type="submit"
            form="edit-game"
            variant="primary"
            disabled={write.isPending}
          >
            Save
          </Button>
        </>
      }
    >
      <EditGameForm
        id="edit-game"
        game={{
          kind: data.kind,
          source: data.source,
          date: data.local_date,
          time: data.local_time,
          rink: data.rink,
          lockerRoom: data.locker_room ?? "",
          opponent: data.opponent,
          opponentIsTeam: Boolean(data.opponent_team_id),
          minutes: length,
        }}
        timeZone={data.timeZone}
        error={write.error as ScheduleError}
        pending={write.isPending}
        onSubmit={(fields) => {
          if (!fields) {
            onClose();
            return;
          }
          write.mutate(
            { action: "game-edit", id: data.id, ...fields },
            {
              onSuccess: () => {
                toast("Game saved.");
                onClose();
              },
            },
          );
        }}
      />
      {data.deletable && confirming && (
        <ConfirmDialog
          title="Delete this game?"
          confirm="Delete game"
          cancel="Keep game"
          tone="danger"
          busy={remove.isPending}
          error={remove.error}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            remove.mutate(
              { action: "game-delete", id: data.id },
              { onSuccess: onDeleted },
            )
          }
        >
          <p>
            {data.team?.name}{" "}
            {data.kind === "practice" ? "practice" : `vs ${opponentName(data)}`}
          </p>
          <p>{stamp(data.starts_at, data.timeZone)}</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
