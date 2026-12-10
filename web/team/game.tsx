import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { OPEN_IN_DISCORD } from "../../src/copy";
import type { readGame } from "../../src/team/games";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { TeamLogo } from "../teams";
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
import { calledOffKey, clock, dayLabel, stamp, zoneLabel } from "./format";
import { pickOf, type ScheduleError, ScheduleErrors } from "./games";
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
  const { guild, operator } = useWorkspace();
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
            to={operator ? "/games" : "/profile"}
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

const opponentName = (data: Game) =>
  data.opponentTeam?.name ||
  data.opponent ||
  (data.kind === "practice" ? "practice" : "TBD");

function GameView({ data }: { data: Game }) {
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const write = useWrite(guild, data.csrf, "team");
  const [dialog, setDialog] = useState<"edit" | "cancel" | "restore">();
  const calledOffStatus = calledOffKey(data.status);
  const cancelled = calledOffStatus !== null;
  const postponed = data.status === "postponed";
  const restorable =
    cancelled && (data.source === "manual" || data.edited.includes("status"));
  const gameNote = [
    ...(data.kind === "scrimmage" || data.kind === "playoff"
      ? [KINDS[data.kind]]
      : []),
    ...(data.home === null ? [] : [data.home ? "Home" : "Away"]),
  ];
  const live = !cancelled && data.status !== "final";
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
      <PageHeading
        title={title}
        leading={
          data.opponentTeam ? (
            <TeamLogo id={data.opponentTeam.logo_emoji_id} size={40} />
          ) : data.opponentLogo ? (
            <TeamLogo src={data.opponentLogo} size={40} />
          ) : undefined
        }
      >
        {calledOffStatus && <StatusBadge status={calledOffStatus} />}
        <div className="game-actions">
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
          {restorable && (
            <Button variant="primary" onClick={() => setDialog("restore")}>
              Restore game
            </Button>
          )}
        </div>
      </PageHeading>
      <div className="panel-grid">
        <Panel title="Details">
          <dl className="details">
            <dt>When</dt>
            <dd className={cancelled ? "struck" : undefined}>
              {dayLabel(data.starts_at, data.timeZone)},{" "}
              {clock(data.starts_at, data.timeZone)}
              {gameNote.length > 0 && (
                <span className="muted"> · {gameNote.join(" · ")}</span>
              )}
              {data.previous_starts_at !== null && !cancelled && (
                <span className="muted moved">
                  Moved from {stamp(data.previous_starts_at, data.timeZone)}
                </span>
              )}
            </dd>
            {data.rink && (
              <>
                <dt>Rink</dt>
                <dd>{data.rink}</dd>
              </>
            )}
            {data.season && (
              <>
                <dt>Season</dt>
                <dd>{data.season}</dd>
              </>
            )}
          </dl>
        </Panel>
        <ResultPanel data={data} cancelled={cancelled} />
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
      </div>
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

const ENDED = Object.entries({
  REG: "Regulation",
  OT: "Overtime",
  SO: "Shootout",
});

/** The score, the MVP and our goals; a Captain or Alternate enters the score of a game the league has not reported. */
function ResultPanel({ data, cancelled }: { data: Game; cancelled: boolean }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [open, setOpen] = useState(false);
  const started = data.starts_at * 1000 <= Date.now();
  const scored = data.goals_for !== null && data.goals_against !== null;
  if (cancelled || data.kind === "practice" || (!scored && !started))
    return null;
  const mayEnter = data.result_source !== "league";
  const goals = data.resultInfo.goals;
  return (
    <>
      <Panel
        title="Result"
        actions={
          mayEnter && (
            <Button onClick={() => setOpen(true)}>
              {scored ? "Edit result" : "Enter result"}
            </Button>
          )
        }
      >
        <dl className="details">
          {scored && (
            <>
              <dt>Score</dt>
              <dd>
                {data.result ?? ""} {data.goals_for}–{data.goals_against}
                {data.decided_in && data.decided_in !== "REG" && (
                  <span className="muted"> {data.decided_in}</span>
                )}
                {data.result_source !== "league" &&
                  data.kind !== "scrimmage" && (
                    <span className="muted"> Unofficial</span>
                  )}
              </dd>
            </>
          )}
          {data.resultInfo.mvp && (
            <>
              <dt>MVP</dt>
              <dd>{data.resultInfo.mvp}</dd>
            </>
          )}
        </dl>
        {goals.length > 0 && (
          <div className="record-list">
            {goals.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: goal lines repeat and keep the sheet's order
              <div className="record" key={index}>
                {line}
              </div>
            ))}
          </div>
        )}
        {!scored && !data.resultInfo.mvp && <p className="empty">No result.</p>}
      </Panel>
      {open && (
        <Modal
          title="Enter result"
          onClose={() => setOpen(false)}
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
                    setOpen(false);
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
                <select
                  name="decidedIn"
                  defaultValue={data.decided_in ?? "REG"}
                >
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
      )}
    </>
  );
}

const SIDES = Object.entries({
  scrimmage: "Scrimmage",
  practice: "Practice",
  game: "Game",
});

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
  const [kind, setKind] = useState(data.kind);
  const [pick, setPick] = useState("");
  const [time, setTime] = useState(data.local_time);
  const [confirming, setConfirming] = useState(false);
  const error = write.error as ScheduleError;
  const length = Math.round((data.ends_at - data.starts_at) / 60);
  const submit = (form: FormData, force = false) => {
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const patch: Record<string, unknown> = {};
    if (text("date") !== data.local_date) patch.date = text("date");
    if (text("time") !== data.local_time) patch.time = text("time");
    if (text("rink") !== data.rink) patch.rink = text("rink");
    if (form.has("opponent") && text("opponent") !== data.opponent)
      patch.opponent = text("opponent");
    if (text("minutes") && Number(text("minutes")) !== length)
      patch.minutes = Number(text("minutes"));
    if (kind !== data.kind) patch.kind = kind;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    write.mutate(
      {
        action: "game-edit",
        id: data.id,
        ...patch,
        ...(pick && pickOf(error) ? { pick } : {}),
        ...(force ? { force: true } : {}),
      },
      {
        onSuccess: () => {
          toast("Game saved.");
          onClose();
        },
      },
    );
  };
  const manual = data.source === "manual";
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
        <Form
          id="edit-game"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            submit(new FormData(event.currentTarget));
          }}
        >
          {manual && (
            <Segmented label="Game type" hideLabel>
              {SIDES.map(([value, label]) => (
                <Button
                  key={value}
                  aria-pressed={kind === value}
                  onClick={() => setKind(value)}
                >
                  {label}
                </Button>
              ))}
            </Segmented>
          )}
          <div className="form-grid form-grid--two">
            <Field label="Date">
              <input
                name="date"
                type="date"
                required
                defaultValue={data.local_date}
              />
            </Field>
            <Field
              label="Time"
              suffix={zoneLabel(data.timeZone, data.local_date)}
              error={error?.field === "time" ? error.message : null}
            >
              <input
                name="time"
                type="time"
                required
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </Field>
            <Field label="Rink">
              <input name="rink" maxLength={80} defaultValue={data.rink} />
            </Field>
            {!data.opponent_team_id && kind !== "practice" && (
              <Field label="Opponent">
                <input
                  name="opponent"
                  maxLength={80}
                  defaultValue={data.opponent}
                />
              </Field>
            )}
            {manual && (
              <Field label="Length" suffix="min">
                <input
                  name="minutes"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={240}
                  defaultValue={length}
                />
              </Field>
            )}
          </div>
          <ScheduleErrors
            error={error}
            time={time}
            pick={pick}
            setPick={setPick}
            pending={write.isPending}
            onForce={() => {
              const form = document.getElementById(
                "edit-game",
              ) as HTMLFormElement | null;
              if (form) submit(new FormData(form), true);
            }}
          />
        </Form>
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
