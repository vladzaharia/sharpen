import { Trash2, TriangleAlert, Users } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { paintProps } from "../../../packages/ui/src/paint";
import {
  ANNOUNCEMENT_MAX,
  ANNOUNCEMENT_MISSING,
  announcementTextError,
} from "../../../src/core/game-announcements";
import type { GameAnnouncement } from "../../../src/team/announcements";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Button, ConfirmDialog, Form, Notice, TextArea, toast } from "../../ui";
import { useTeamText } from "../team-text";
import styles from "./announcement-form.css?url";
import { type AnnouncementChange, waitingForGame } from "./announcement-queue";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

/** The black line over the message: what happened to it, and what the person can do. */
function Line({
  sign,
  failed,
  children,
  answers,
}: {
  sign: ReactNode;
  failed?: boolean;
  children: ReactNode;
  answers: { label: string; onClick: () => void }[];
}) {
  return (
    <div
      className="rally-announcement-form__line"
      role={failed ? "alert" : "status"}
      data-failed={failed ? "" : undefined}
      {...paintProps("black")}
    >
      {sign}
      <span>{children}</span>
      {answers.map(({ label, onClick }) => (
        <Button key={label} variant="quiet" onClick={onClick}>
          {label}
        </Button>
      ))}
    </div>
  );
}

/** The composer of one game, for one visit: what is written here, or else a change that waited for
 * a signal and met a newer one. It stays mounted from the first press to the close, so what was
 * typed and what was answered last through a removal that is called off. */
export function useComposer(game: Game, now: number) {
  const { announcements } = useRallyQueues();
  const { drafts, offline } = announcements;
  const [chosen, setChosen] = useState<AnnouncementChange>();
  const [kept, setKept] = useState<AnnouncementChange>();
  /** The held change this visit began with, once "Remove" has replaced it. */
  const [held, setHeld] = useState<string>();
  const review = drafts.records.find(({ payload }) =>
    waitingForGame(payload, game.teamId, game.id),
  );
  const change = chosen ?? review?.payload;
  const draft = held ?? (chosen ? undefined : review?.opId);
  const composer = change && (
    <Composer
      key={draft ?? "editing"}
      game={game}
      now={now}
      change={change}
      onClose={() => {
        if (draft) void drafts.remove(offline.store, draft);
        setChosen(undefined);
        setKept(undefined);
        setHeld(undefined);
      }}
      onKeep={kept && (() => setChosen(kept))}
      onRemove={
        change.action === "announcement-edit"
          ? () => {
              const { text: _, ...rest } = change;
              setHeld(draft);
              setKept(change);
              setChosen({ ...rest, action: "announcement-remove" });
            }
          : undefined
      }
    />
  );
  return { write: setChosen, composer };
}

/** Writes, edits and removes one announcement to the team. */
export function Composer({
  game,
  change,
  onClose,
  onRemove,
  onKeep,
}: {
  game: Game;
  now: number;
  change: AnnouncementChange;
  onClose: () => void;
  onRemove?: () => void;
  /** Back to the words, when the removal is called off. */
  onKeep?: () => void;
}) {
  const id = useId();
  const { announcements } = useRallyQueues();
  const sharing = useTeamText();
  const [text, setText] = useState("text" in change ? change.text : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [conflict, setConflict] = useState<GameAnnouncement>();
  /** The version whose change the person has answered. */
  const [settled, setSettled] = useState(0);
  /** A removed announcement goes out as a new one. */
  const [again, setAgain] = useState(false);
  const post = useRef<HTMLButtonElement>(null);
  const adding = again || change.action === "announcement-add";
  const current =
    change.action !== "announcement-add" &&
    game.announcements?.find(
      (note) =>
        note.id === change.announcementId &&
        note.gameId === game.id &&
        note.audience === "team",
    );
  const latest =
    current && conflict && conflict.version > current.version
      ? conflict
      : current;
  const removed =
    !adding && (!latest || failure?.message === ANNOUNCEMENT_MISSING);
  const expected =
    change.action === "announcement-add"
      ? 0
      : Math.max(change.expectedVersion, settled);
  const changed =
    !adding && !removed && latest && latest.version > expected ? latest : null;

  // The answer to a black line hands the keyboard to the button it frees.
  const freed = again ? -1 : settled;
  const first = useRef(freed);
  useLayoutEffect(() => {
    if (first.current === freed) return;
    first.current = freed;
    post.current?.focus({ preventScroll: true });
  }, [freed]);
  // Someone else's change arrives while the person types: a refusal of the older words is over.
  const version = latest ? latest.version : 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new version ends the refusal.
  useEffect(() => {
    setFailure((before) =>
      before?.message === ANNOUNCEMENT_MISSING ? before : null,
    );
  }, [version]);

  async function submit() {
    if (busy || removed || changed) return;
    const removing = change.action === "announcement-remove" && !again;
    if (!removing) {
      const wrong = announcementTextError(text);
      setProblem(wrong || null);
      if (wrong || !(await sharing.allow(text))) return;
    }
    const target = {
      gameId: change.gameId,
      team: change.team,
      audience: change.audience,
    };
    const payload: AnnouncementChange =
      change.action === "announcement-add" || again
        ? { ...target, action: "announcement-add", text: text.trim() }
        : change.action === "announcement-edit"
          ? { ...change, text: text.trim(), expectedVersion: expected }
          : { ...change, expectedVersion: expected };
    setBusy(true);
    setFailure(null);
    try {
      const answer = await announcements.save(payload);
      if (answer && "conflict" in answer) setConflict(answer.conflict.current);
      else onClose();
    } catch (error) {
      setFailure(error as Error);
    } finally {
      setBusy(false);
    }
  }

  if (change.action === "announcement-remove") {
    const warning = removed
      ? "This announcement was removed."
      : changed
        ? "This announcement changed."
        : null;
    return (
      <ConfirmDialog
        title="Remove announcement?"
        confirm="Remove announcement"
        tone="danger"
        busy={busy}
        disabled={Boolean(warning)}
        cancel={warning ? "Close" : "Keep it"}
        onClose={onKeep ?? onClose}
        onConfirm={() => void submit()}
        error={warning ? null : failure}
      >
        {warning && <Notice tone="warning">{warning}</Notice>}
        {!removed && latest && <p dir="auto">{latest.text}</p>}
      </ConfirmDialog>
    );
  }

  return (
    <Task
      title={adding ? "Announce" : "Announcement"}
      className="rally-announcement-form__task"
      busy={busy}
      onClose={onClose}
      footer={
        <div className="rally-announcement-form__foot">
          <Button
            ref={post}
            type="submit"
            form={id}
            variant="primary"
            disabled={busy || removed || Boolean(changed)}
          >
            {adding ? "Announce" : "Save"}
          </Button>
          {onRemove && change.action === "announcement-edit" && !again && (
            <Button
              variant="danger"
              disabled={busy || removed}
              onClick={onRemove}
            >
              <Trash2 size={18} aria-hidden /> Remove
            </Button>
          )}
        </div>
      }
    >
      <Styles href={styles} />
      <Form
        id={id}
        method="post"
        className="rally-announcement-form__form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {removed ? (
          <Line
            sign={<Trash2 aria-hidden />}
            answers={[
              {
                label: "Post again",
                onClick: () => {
                  setFailure(null);
                  setAgain(true);
                },
              },
              { label: "Leave it", onClick: onClose },
            ]}
          >
            This was removed
          </Line>
        ) : changed ? (
          <Line
            sign={<Users aria-hidden />}
            answers={[
              {
                label: "Keep mine",
                onClick: () => {
                  setSettled(changed.version);
                  if (changed.by) toast(`Yours will replace ${changed.by}’s`);
                },
              },
              {
                label: changed.by ? `Take ${changed.by}’s` : "Take theirs",
                onClick: () => {
                  setText(changed.text);
                  setSettled(changed.version);
                },
              },
            ]}
          >
            {changed.by ? `${changed.by} changed this` : "This changed"}
            <small dir="auto">{changed.text}</small>
          </Line>
        ) : (
          failure && (
            <Line
              failed
              sign={<TriangleAlert aria-hidden />}
              answers={[{ label: "Try again", onClick: () => void submit() }]}
            >
              Not saved.
              <small>{failure.message}</small>
            </Line>
          )
        )}
        <TextArea
          label="Message"
          hint={`Visible to ${game.team?.name || "team"} members`}
          error={problem}
          name="text"
          rows={4}
          required
          maxLength={ANNOUNCEMENT_MAX}
          placeholder="Dark jerseys, Room 3"
          value={text}
          readOnly={busy || removed}
          onChange={(event) => {
            setText(event.currentTarget.value);
            setProblem(null);
          }}
        />
      </Form>
      {sharing.dialog}
    </Task>
  );
}
