import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { EVENT_TO_SEND } from "../../../src/copy";
import {
  ANNOUNCEMENT_MAX,
  ANNOUNCEMENT_MISSING,
  announcementTextError,
} from "../../../src/core/game-announcements";
import type { GameAnnouncement } from "../../../src/team/announcements";
import { Crest, clubCrest } from "../../brand";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { dayLabel } from "../../team/format";
import { Button, ConfirmDialog, Field, Form, Notice, Sheet } from "../../ui";
import { CalendarTime } from "../calendar/row";
import {
  AnnouncementNotice,
  AnnouncementText,
  GameAnnouncements,
} from "../game-announcements";
import { useTeamText } from "../team-text";
import { type AnnouncementChange, waitingForGame } from "./announcement-queue";
import { gameKey, todayKey } from "./data";
import { gameLink } from "./game-links";
import { gameTitle } from "./gameday";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

export function GameContext({ game }: { game: Game }) {
  return (
    <div className="gd-cancel-game">
      {game.team && <Crest team={clubCrest(game.team)} size={32} decorative />}
      <span>
        <strong>
          {game.kind === "practice"
            ? `${game.team?.name ?? ""} practice`
            : gameTitle(game)}
        </strong>
        <small>
          {dayLabel(game.startsAt, game.timeZone)} ·{" "}
          <CalendarTime
            startsAt={game.startsAt}
            timeZone={game.timeZone}
            className="gd-context-clock"
          />
        </small>
      </span>
    </div>
  );
}

export function Composer({
  game,
  now,
  change,
  onClose,
  onRemove,
}: {
  game: Game;
  now: number;
  change: AnnouncementChange;
  onClose: () => void;
  /** Where the list has no menu, the edit sheet is the way to remove. */
  onRemove?: () => void;
}) {
  const id = useId();
  const { announcements } = useRallyQueues();
  const sharing = useTeamText();
  const [text, setText] = useState("text" in change ? change.text : "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Error | null>(null);
  const [conflict, setConflict] = useState<GameAnnouncement>();
  const adding = change.action === "announcement-add";
  const current =
    !adding &&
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
  const changed = latest && !adding && latest.version > change.expectedVersion;
  const clock = { timeZone: game.timeZone, now };
  const warning = removed
    ? "This announcement was removed."
    : changed
      ? "This announcement changed."
      : null;

  async function submit() {
    if (busy || removed) return;
    const removing = change.action === "announcement-remove";
    if (!removing) {
      const problem = announcementTextError(text);
      if (problem) {
        setFailure(new Error(problem));
        return;
      }
      if (!(await sharing.allow(text))) return;
    }
    const payload = removing
      ? change
      : {
          ...change,
          text: text.trim(),
          ...(changed && latest && { expectedVersion: latest.version }),
        };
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

  if (change.action === "announcement-remove")
    return (
      <ConfirmDialog
        title="Remove announcement?"
        confirm="Remove"
        tone="danger"
        busy={busy}
        disabled={Boolean(warning)}
        cancel={warning ? "Close" : "Keep"}
        onClose={onClose}
        onConfirm={() => void submit()}
        error={warning ? null : failure}
      >
        <GameContext game={game} />
        {warning && <Notice tone="warning">{warning}</Notice>}
        {!removed && latest && (
          <AnnouncementText announcement={latest} {...clock} />
        )}
      </ConfirmDialog>
    );

  return (
    <Sheet
      title={adding ? "Add announcement" : "Edit announcement"}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          {onRemove && change.action === "announcement-edit" && (
            <Button
              variant="danger"
              disabled={busy || removed}
              onClick={onRemove}
            >
              <Trash2 size={16} aria-hidden /> Remove
            </Button>
          )}
          <Button disabled={busy} onClick={onClose}>
            {removed ? "Close" : changed ? "Keep latest" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={busy || removed}
          >
            {adding ? "Post" : changed ? "Replace" : "Save changes"}
          </Button>
        </>
      }
    >
      <GameContext game={game} />
      {warning && <Notice tone="warning">{warning}</Notice>}
      {!removed && changed && latest && (
        <AnnouncementText announcement={latest} {...clock} />
      )}
      <Form
        id={id}
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field
          label={`Visible to ${game.team?.name || "team"} members`}
          error={!removed ? failure?.message : null}
        >
          <textarea
            name="text"
            rows={4}
            required
            maxLength={ANNOUNCEMENT_MAX}
            value={text}
            readOnly={busy || removed}
            onChange={(event) => {
              setText(event.currentTarget.value);
              setFailure(null);
            }}
          />
        </Field>
      </Form>
      {sharing.dialog}
    </Sheet>
  );
}

const readerOf = (game: Game, home?: boolean) => ({
  guild: game.guildId,
  team: game.teamId,
  viewer: game.viewer.discordId,
  csrf: game.csrf,
  queryKey: home
    ? [...todayKey(game.guildId), "home", game.teamId]
    : gameKey(game.guildId, game.id),
});

/** The unread announcement over Rally's home. */
export function RallyNotice({ game, now }: { game: Game; now: number }) {
  return (
    <AnnouncementNotice
      gameId={game.id}
      reader={readerOf(game, true)}
      announcements={game.announcements}
      now={now}
      timeZone={game.timeZone}
    />
  );
}

export function RallyAnnouncements({
  game,
  now,
  home,
}: {
  game: Game;
  now: number;
  home?: boolean;
}) {
  const {
    announcements: { offline, drafts },
  } = useRallyQueues();
  const search = useSearch({ strict: false });
  const [chosen, setChosen] = useState<AnnouncementChange>();
  const target = {
    gameId: game.id,
    team: game.teamId,
    audience: "team" as const,
  };
  const here = (op: { payload: object }) =>
    waitingForGame(op.payload, game.teamId, game.id);
  const pending = offline.ops.filter(here);
  const review = drafts.records.find(here);
  const active = chosen ?? review?.payload;
  const change = (note: GameAnnouncement) => ({
    ...target,
    announcementId: note.id,
    expectedVersion: note.version,
  });
  return (
    <div>
      <GameAnnouncements
        gameId={game.id}
        reader={readerOf(game, home)}
        announcements={game.announcements}
        now={now}
        timeZone={game.timeZone}
        more={
          home && (
            <Link {...gameLink(search, game.guildId, game, "game", false)}>
              All announcements <ArrowRight size={16} aria-hidden />
            </Link>
          )
        }
        add={
          <Button
            variant="quiet"
            aria-label="Add announcement"
            aria-haspopup="dialog"
            onClick={() =>
              setChosen({ ...target, action: "announcement-add", text: "" })
            }
          >
            <Plus size={16} aria-hidden /> Add
          </Button>
        }
        options={(note) => (
          <RowMenu
            label={`Announcement options · ${note.text}`}
            disabled={pending.some(
              ({ payload }) =>
                (payload as { announcementId?: string }).announcementId ===
                note.id,
            )}
          >
            <RowMenuItem
              onClick={() =>
                setChosen({
                  ...change(note),
                  action: "announcement-edit",
                  text: note.text,
                })
              }
            >
              <Pencil size={16} aria-hidden /> Edit announcement
            </RowMenuItem>
            <RowMenuItem
              destructive
              onClick={() =>
                setChosen({ ...change(note), action: "announcement-remove" })
              }
            >
              <Trash2 size={16} aria-hidden /> Remove announcement
            </RowMenuItem>
          </RowMenu>
        )}
      />
      {pending.map(({ opId, payload }) => {
        const op = payload as AnnouncementChange;
        if (opId === offline.sending) return null;
        return (
          <Notice key={opId}>
            {EVENT_TO_SEND} · {"text" in op ? op.text : "Remove announcement"}
          </Notice>
        );
      })}
      {active && (
        <Composer
          key={chosen ? "editing" : review?.opId}
          change={active}
          game={game}
          now={now}
          onClose={() => {
            if (!chosen && review)
              void drafts.remove(offline.store, review.opId);
            setChosen(undefined);
          }}
        />
      )}
    </div>
  );
}
