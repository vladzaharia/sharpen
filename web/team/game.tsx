import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  CalendarDays,
  ClipboardPen,
  DoorOpen,
  MapPin,
  Pencil,
  RefreshCw,
  Shirt,
  Star,
  Trophy,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  LEAGUE_CHECK_AGAIN,
  LEAGUE_CHECKING_AGAIN,
  lockerRoomName,
  OPEN_IN_DISCORD,
  resultAction,
} from "../../src/copy";
import type { readGame } from "../../src/team/games";
import { restorable } from "../../src/team/restorable";
import {
  type Fact,
  FactsRow,
  GameHero,
  motionClass,
  SegmentScore,
  SegmentTime,
} from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { useOwnProfilePath } from "../own-profile";
import {
  Button,
  ConfirmDialog,
  Failure,
  Field,
  Form,
  Modal,
  PageHeading,
  Panel,
  StatusBadge,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { calledOffKey, clock, dayLabel, stamp } from "./format";
import { EditGameForm, type ScheduleError } from "./game-form";
import { LineupEmpty, LineupSheet, WhosIn } from "./game-roster";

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
  const { guild, operator } = useWorkspace();
  const mine = useOwnProfilePath(guild);
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-game", gameId],
    queryFn: ({ signal }) =>
      get<Game>("/api/team/game", { guild, values: { id: gameId }, signal }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError && query.data === undefined)
    return (
      <Failure
        error={query.error}
        retry={() => void query.refetch()}
        action={
          <Link
            className="button"
            to={operator ? "/games" : mine}
            search={scopedSearch({}, guild)}
          >
            {operator ? "Games" : "My profile"}
          </Link>
        }
      />
    );
  return (
    <QueryContent query={query}>
      {(data) => <GameView data={data} />}
    </QueryContent>
  );
}

/** Whether a game has begun, by the one reading of the clock the page holds. */
export const started = (startsAt: number, now: number) => startsAt <= now;

const opponentName = (data: Game) =>
  data.opponentTeam?.name ||
  data.opponent ||
  (data.kind === "practice" ? "practice" : "TBD");

function GameView({ data }: { data: Game }) {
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
  // One reading of the clock decides "started" for the hero and for the Enter result button.
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const live = !cancelled && data.status !== "final";
  const mayEnter =
    data.mayEnterResult &&
    !cancelled &&
    data.kind !== "practice" &&
    (data.goals_for !== null || started(data.starts_at, now));
  // A called-off game and a practice have no result to show.
  const scored = !cancelled && data.kind !== "practice";
  const goals = scored ? (data.resultInfo.goals ?? []) : [];
  const title =
    data.kind === "practice"
      ? `${data.team?.name ?? "Team"} practice`
      : `${data.team?.name ?? "Team"} vs ${opponentName(data)}`;
  const heading = `${dayLabel(data.starts_at, data.timeZone)} ${
    data.kind === "practice" ? "practice" : `vs ${opponentName(data)}`
  }`;
  useEffect(() => {
    document.title = `${title} · Sharpen`;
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
  const act = (payload: object, done: string, close = true) =>
    write.mutate(
      { id: data.id, ...payload },
      {
        onSuccess: () => {
          if (close) setDialog(undefined);
          toast(done);
        },
        onError: (error) => toast(error.message, "error"),
      },
    );
  return (
    <>
      <PageHeading title={title}>
        {calledOffStatus && <StatusBadge status={calledOffStatus} />}
        <div className="game-actions">
          {mayEnter && (
            <Button onClick={() => setDialog("result")}>
              <ClipboardPen size={16} aria-hidden />
              {resultAction(data.goals_for !== null)}
            </Button>
          )}
          {data.checkable && (
            <Button
              disabled={write.isPending || data.checkedToday}
              onClick={() =>
                act(
                  { action: "game-check-again" },
                  LEAGUE_CHECKING_AGAIN,
                  false,
                )
              }
            >
              <RefreshCw size={16} aria-hidden />
              {LEAGUE_CHECK_AGAIN}
            </Button>
          )}
          {live && (
            <>
              <Button onClick={() => setDialog("edit")}>
                <Pencil size={16} aria-hidden />
                Edit
              </Button>
              <Button variant="danger" onClick={() => setDialog("cancel")}>
                <X size={16} aria-hidden />
                Cancel game
              </Button>
            </>
          )}
          {canRestore && (
            <Button variant="primary" onClick={() => setDialog("restore")}>
              Restore game
            </Button>
          )}
        </div>
      </PageHeading>
      <GameSummary data={data} cancelled={cancelled} now={now} />
      <div className="game-panels">
        <WhosIn roster={data.roster} counts={data.counts} open={live} />
        <div className="game-side">
          {data.lineup ? (
            <LineupSheet lineup={data.lineup} roster={data.roster} />
          ) : cancelled || data.status === "final" ? null : (
            <LineupEmpty />
          )}
          <Panel title="Posts">
            {visible.length === 0 ? (
              <p className="empty">No posts.</p>
            ) : (
              <div className="record-list">
                {visible.map((post) => (
                  <div className="record" key={post.key}>
                    <span className="record-label">
                      <strong>{post.label}</strong>
                      <span className="muted">
                        {post.state === "failed" && post.error
                          ? post.error
                          : post.at === null
                            ? "After final"
                            : stamp(post.at, data.timeZone)}
                      </span>
                    </span>
                    {post.state === "failed" && (
                      <span className="actions">
                        <StatusBadge status="post-failed" />
                        {mayRetry && (
                          <Button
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
                        )}
                      </span>
                    )}
                    {post.state === "retrying" && (
                      <StatusBadge status="retrying" />
                    )}
                    {post.state === "posted" &&
                      post.channelId &&
                      post.messageId && (
                        <a
                          className="button"
                          href={`https://discord.com/channels/${data.guildId}/${post.channelId}/${post.messageId}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {OPEN_IN_DISCORD}
                        </a>
                      )}
                  </div>
                ))}
              </div>
            )}
          </Panel>
          {goals.length > 0 && (
            <Panel title="Goals">
              <div className="record-list">
                {goals.map((line, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: goal lines repeat and keep the sheet's order
                  <div className="record" key={index}>
                    {line}
                  </div>
                ))}
              </div>
            </Panel>
          )}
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
    logoUrl: data.team?.logo_emoji_id
      ? `/team-logos/${data.team.logo_emoji_id}.png`
      : null,
  };
  const them = {
    name: opponentName(data),
    logoUrl: data.opponentTeam?.logo_emoji_id
      ? `/team-logos/${data.opponentTeam.logo_emoji_id}.png`
      : data.opponentLogo,
  };
  const away = data.home === 0;
  const scored = data.goals_for !== null && data.goals_against !== null;
  const day = dayLabel(data.starts_at, data.timeZone);
  const today = !scored && !cancelled && day === dayLabel(now, data.timeZone);
  const [time = "", period] = clock(data.starts_at, data.timeZone).split(/\s/);
  const note = [
    ...(data.kind === "scrimmage" || data.kind === "playoff"
      ? [KINDS[data.kind]]
      : []),
    ...(data.home === null ? [] : [data.home ? "Home" : "Away"]),
  ].join(" · ");
  const top = scored
    ? ["Final", ENDED_IN[data.decided_in ?? ""]].filter(Boolean).join(" · ")
    : today
      ? "Today"
      : ((note || KINDS[data.kind]) ?? "Game");
  const facts: Fact[] = [
    { icon: CalendarDays, text: day },
    ...(data.rink.trim() ? [{ icon: MapPin, text: data.rink.trim() }] : []),
    ...(data.locker_room.trim()
      ? [{ icon: DoorOpen, text: lockerRoomName(data.locker_room) }]
      : []),
    ...(data.jersey
      ? [
          {
            icon: Shirt,
            text: `${data.jersey === "dark" ? "Dark" : "Light"} jersey`,
          },
        ]
      : []),
    ...(data.season ? [{ icon: Trophy, text: data.season }] : []),
    ...(data.resultInfo.mvp && !cancelled && data.kind !== "practice"
      ? [{ icon: Star, text: `MVP ${data.resultInfo.mvp}` }]
      : []),
  ];
  const homeScore = away ? data.goals_against : data.goals_for;
  const awayScore = away ? data.goals_for : data.goals_against;
  const moved = data.previous_starts_at !== null && !cancelled && !scored;
  const unreported =
    !scored &&
    !cancelled &&
    data.kind !== "practice" &&
    started(data.starts_at, now) &&
    !moved;
  return (
    <section
      className={`panel game-summary ${motionClass.enter}${cancelled ? " game-summary--off" : ""}`}
    >
      <GameHero
        left={away ? them : us}
        right={away ? us : them}
        top={{ text: top }}
        under={
          scored ? (
            <>
              {data.resultInfo.score?.outcome}
              {data.resultInfo.score?.unofficial && (
                <>
                  {data.resultInfo.score.outcome ? " · " : ""}
                  <span className="muted">Unofficial</span>
                </>
              )}
            </>
          ) : moved && data.previous_starts_at !== null ? (
            `Moved from ${stamp(data.previous_starts_at, data.timeZone)}`
          ) : unreported ? (
            "No result"
          ) : undefined
        }
      >
        {scored && homeScore !== null && awayScore !== null ? (
          <span className={motionClass.pop}>
            <SegmentScore home={homeScore} away={awayScore} />
          </span>
        ) : (
          <SegmentTime
            time={time}
            period={period === "AM" || period === "PM" ? period : undefined}
          />
        )}
      </GameHero>
      <FactsRow items={facts} />
    </section>
  );
}

const ENDED = Object.entries({
  REG: "Regulation",
  OT: "Overtime",
  SO: "Shootout",
});

/** A Captain or Alternate enters the score of a game the league has not reported. */
function ResultModal({ data, onClose }: { data: Game; onClose: () => void }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  return (
    <Modal
      title="Enter result"
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          type="submit"
          form="enter-result"
          variant="primary"
          disabled={write.isPending}
        >
          Save
        </Button>
      }
    >
      <Form
        id="enter-result"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          write.mutate(
            {
              action: "result-enter",
              id: data.id,
              goalsFor: String(form.get("goalsFor") ?? ""),
              goalsAgainst: String(form.get("goalsAgainst") ?? ""),
              decidedIn: String(form.get("decidedIn") ?? "REG"),
            },
            {
              onSuccess: () => {
                toast("Result saved.");
                onClose();
              },
              onError: (error) => toast(error.message, "error"),
            },
          );
        }}
      >
        <div className="form-grid form-grid--two">
          <Field label={data.team?.name ?? "Our goals"}>
            <input
              name="goalsFor"
              type="number"
              inputMode="numeric"
              min={0}
              max={99}
              required
              defaultValue={data.goals_for ?? ""}
            />
          </Field>
          <Field label={opponentName(data)}>
            <input
              name="goalsAgainst"
              type="number"
              inputMode="numeric"
              min={0}
              max={99}
              required
              defaultValue={data.goals_against ?? ""}
            />
          </Field>
          <Field label="Ended in">
            <select name="decidedIn" defaultValue={data.decided_in ?? "REG"}>
              {ENDED.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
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
