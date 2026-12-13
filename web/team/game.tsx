import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  CalendarDays,
  ClipboardPen,
  Pencil,
  RefreshCw,
  Star,
  Trophy,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  LEAGUE_CHECK_AGAIN,
  LEAGUE_CHECKING_AGAIN,
  OPEN_IN_DISCORD,
  OPPONENT_FALLBACK,
  RESULT_SAVE,
  RESULT_SAVED,
  resultAction,
} from "../../src/copy";
import { APP_NAMES } from "../../src/core/app-names";
import type { readGame } from "../../src/team/games";
import { restorable } from "../../src/team/restorable";
import { type Fact, GameHero, gameDay } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { ListRow, PageActions, RowList } from "../list";
import { useOwnProfilePath } from "../own-profile";
import { RowMenuItem } from "../row-menu";
import { useSessionClock, withServerClock } from "../session-clock";
import {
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
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { calledOffKey, dayLabel, stamp } from "./format";
import { EditGameForm, type ScheduleError } from "./game-form";
import { LineupEmpty, LineupSheet, WhosIn } from "./game-roster";
import { ResultFields, readResult, resultDefaults } from "./result-form";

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
  const mine = useOwnProfilePath(guild);
  const query = useQuery({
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
    scheduled && start !== undefined ? [{ startsAt: start }] : [],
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
              to={manager ? "/games" : mine}
              search={scopedSearch({}, guild)}
            >
              {manager ? "Games" : "My profile"}
            </Link>
          }
        />
      </div>
    );
  return (
    <QueryContent query={query}>
      {(data) => <GameView key={data.id} data={data} now={now} />}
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
  const navigate = useNavigate();
  const write = useWrite(guild, data.csrf, "team");
  const [dialog, setDialog] = useState<
    "edit" | "cancel" | "restore" | "result"
  >();
  const calledOffStatus = calledOffKey(data.status);
  const cancelled = calledOffStatus !== null;
  const postponed = data.status === "postponed";
  const canRestore = restorable(data);
  const live = !cancelled && data.status !== "final";
  const mayEnter =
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
  const mayRetry = !cancelled && data.status !== "final";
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
    data.home == null || data.kind === "practice"
      ? null
      : data.home
        ? "Home"
        : "Away",
    data.season,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <GameSummary data={data} cancelled={cancelled} now={now} />
      <div className="app-content game-work">
        <div className="game-toolbar">
          {note && <strong>{note}</strong>}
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
                ) : data.checkable ? (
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
              {data.checkable && mayEnter && (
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
        <div className="game-panels">
          <WhosIn roster={data.roster} counts={data.counts} open={live} />
          <div className="game-side">
            {data.lineup ? (
              <LineupSheet lineup={data.lineup} roster={data.roster} />
            ) : cancelled || data.status === "final" ? null : (
              <LineupEmpty />
            )}
            {goals.length > 0 && (
              <Panel title="Goals">
                <ol className="game-goals">
                  {goals.map((line, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: goal lines repeat and keep the sheet's order
                    <li key={index}>{line}</li>
                  ))}
                </ol>
              </Panel>
            )}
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
                        post.state === "failed" && mayRetry ? (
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
                            Retry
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
      {dialog === "result" && (
        <ResultModal data={data} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "edit" && (
        <EditGame
          data={data}
          heading={heading}
          onClose={() => setDialog(undefined)}
          onDeleted={() => {
            toast("Game deleted.");
            void navigate({ to: "/games", search: scopedSearch({}, guild) });
          }}
        />
      )}
      {dialog === "restore" && (
        <ConfirmDialog
          title={`Restore ${title}?`}
          confirm="Restore game"
          cancel={postponed ? "Keep postponed" : "Keep cancelled"}
          busy={write.isPending}
          error={write.error}
          onClose={() => setDialog(undefined)}
          onConfirm={() => act({ action: "game-restore" }, "Game restored.")}
        >
          <p>Who's in opens again with the answers kept.</p>
        </ConfirmDialog>
      )}
      {dialog === "cancel" && (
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

const ENDED_IN: Record<string, string> = {
  OT: "Overtime",
  SO: "Shootout",
};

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
  const away = !practice && data.home === 0;
  const calledOff =
    calledOffKey(data.status) ?? (cancelled ? "cancelled" : null);
  const scored =
    !calledOff &&
    !practice &&
    data.goals_for !== null &&
    data.goals_against !== null;
  const state = calledOff ?? (scored ? "final" : "scheduled");
  const day = dayLabel(data.starts_at, data.timeZone);
  const facts: Fact[] = [];
  // Relative dates on the dial still need an unambiguous calendar date.
  if (
    state === "scheduled" &&
    !started(data.starts_at, now) &&
    gameDay(data.starts_at, now, data.timeZone) !== day
  )
    facts.push({ icon: CalendarDays, text: day });
  const endedIn = ENDED_IN[data.decided_in ?? ""];
  if (scored && endedIn) facts.push({ icon: Trophy, text: endedIn });
  if (data.resultInfo.mvp && !calledOff && !practice)
    facts.push({ icon: Star, text: `MVP ${data.resultInfo.mvp}` });
  const moved = data.previous_starts_at !== null && !calledOff && !scored;
  const unreported =
    !scored && !calledOff && !practice && started(data.starts_at, now);
  return (
    <GameHero
      left={away ? them : us}
      right={practice ? null : away ? us : them}
      startsAt={data.starts_at}
      now={now}
      timeZone={data.timeZone}
      state={state}
      score={
        scored
          ? {
              left: away ? data.goals_against : data.goals_for,
              right: away ? data.goals_for : data.goals_against,
            }
          : null
      }
      rink={data.rink}
      lockerRoom={data.locker_room}
      jersey={data.jersey}
      facts={facts}
      under={
        scored && data.resultInfo.score ? (
          <>
            <strong>{data.resultInfo.score.outcome}</strong>
            {data.resultInfo.score.unofficial && (
              <>
                {data.resultInfo.score.outcome ? " · " : ""}
                <span>Unofficial</span>
              </>
            )}
          </>
        ) : moved && data.previous_starts_at !== null ? (
          `Moved from ${stamp(data.previous_starts_at, data.timeZone)}`
        ) : unreported ? (
          "No result"
        ) : undefined
      }
    />
  );
}

/** A Captain or Alternate enters the score of a game the league has not reported. */
function ResultModal({ data, onClose }: { data: Game; onClose: () => void }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  return (
    <Modal
      title={resultAction(data.goals_for !== null)}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          type="submit"
          form="enter-result"
          variant="primary"
          disabled={write.isPending}
        >
          {RESULT_SAVE}
        </Button>
      }
    >
      <Form
        id="enter-result"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          write.mutate(
            {
              action: "result-enter",
              id: data.id,
              ...readResult(new FormData(event.currentTarget)),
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
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
        <ResultFields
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
  const write = useWrite(guild, data.csrf, "team");
  const remove = useWrite(guild, data.csrf, "team");
  const [confirming, setConfirming] = useState(false);
  const length = Math.round((data.ends_at - data.starts_at) / 60);
  return (
    <>
      <Modal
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
      </Modal>
      {confirming && (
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
        />
      )}
    </>
  );
}
