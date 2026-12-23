import { Megaphone } from "lucide-react";
import { useState } from "react";
import { Group, ListRow, Plate, RowList } from "../../../packages/ui/src";
import { EVENT_TO_SEND } from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { BlockButton } from "../../shell/account/block";
import { Styles } from "../../shell/styles";
import { clock, dayLabel } from "../../team/format";
import { Button } from "../../ui";
import { CalendarTime } from "../calendar/row";
import { AnnouncementNotice } from "../game-announcements";
import { Composer } from "./announcement-form";
import styles from "./announcement-form.css?url";
import { type AnnouncementChange, waitingForGame } from "./announcement-queue";
import { gameKey, todayKey } from "./data";
import { gameTitle } from "./gameday";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

export { Composer };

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

/** A plate only when no two people have this name. */
const authorSign = (game: Game, by: string | null) => {
  const named = game.people.filter(({ name }) => name === by);
  return named.length === 1 ? (
    <Plate number={named[0]?.number} />
  ) : (
    <Megaphone aria-hidden />
  );
};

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

const CELLS = { lead: true, action: true, menu: true };

/** Everything the team has been told about this game, with the ways to add to it and to change it. */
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
  const [chosen, setChosen] = useState<AnnouncementChange>();
  const target = {
    gameId: game.id,
    team: game.teamId,
    audience: "team" as const,
  };
  const here = (op: { payload: object }) =>
    waitingForGame(op.payload, game.teamId, game.id);
  const pending = offline.ops.filter(
    (op) => here(op) && op.opId !== offline.sending,
  );
  const review = drafts.records.find(here);
  const active = chosen ?? review?.payload;
  const notes = (game.announcements ?? []).filter(
    ({ gameId, audience, text }) =>
      gameId === game.id && audience === "team" && text.trim(),
  );
  const at = (seconds: number) =>
    dayLabel(seconds, game.timeZone) === dayLabel(now, game.timeZone)
      ? clock(seconds, game.timeZone)
      : `${dayLabel(seconds, game.timeZone)}, ${clock(seconds, game.timeZone)}`;
  return (
    <Group name="Announcements">
      <Styles href={styles} />
      <AnnouncementNotice
        gameId={game.id}
        reader={readerOf(game, home)}
        announcements={game.announcements}
        now={now}
        timeZone={game.timeZone}
      />
      <div className="rally-announcement-form__told">
        {notes.length + pending.length > 0 ? (
          <RowList label="Announcements" cells={CELLS}>
            {notes.map((note) => (
              <ListRow
                key={note.id}
                lead={authorSign(game, note.by)}
                name={note.text}
                meta={[note.by, at(note.updatedAt)].filter(Boolean).join(", ")}
                action={
                  <Button
                    aria-label={`Edit announcement ${note.text}`}
                    aria-haspopup="dialog"
                    disabled={offline.ops.some(
                      ({ payload }) =>
                        (payload as { announcementId?: string })
                          .announcementId === note.id,
                    )}
                    onClick={() =>
                      setChosen({
                        ...target,
                        announcementId: note.id,
                        expectedVersion: note.version,
                        action: "announcement-edit",
                        text: note.text,
                      })
                    }
                  >
                    Edit
                  </Button>
                }
                menu={
                  note.canBlock && (
                    <BlockButton
                      guild={game.guildId}
                      name={note.by}
                      target={{
                        source: "announcement",
                        announcementId: note.id,
                        version: note.version,
                      }}
                    />
                  )
                }
              />
            ))}
            {pending.map(({ opId, payload }) => {
              const op = payload as AnnouncementChange;
              return (
                <ListRow
                  key={opId}
                  lead={<Megaphone aria-hidden />}
                  name={"text" in op ? op.text : "Remove announcement"}
                  meta={EVENT_TO_SEND}
                />
              );
            })}
          </RowList>
        ) : (
          <p>No announcements</p>
        )}
        <Button
          variant="primary"
          aria-haspopup="dialog"
          onClick={() =>
            setChosen({ ...target, action: "announcement-add", text: "" })
          }
        >
          Announce
        </Button>
      </div>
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
          onRemove={
            active.action === "announcement-edit"
              ? () => {
                  const { text: _, ...rest } = active;
                  setChosen({ ...rest, action: "announcement-remove" });
                }
              : undefined
          }
        />
      )}
    </Group>
  );
}
