import { Megaphone } from "lucide-react";
import { Group, ListRow, Plate, RowList } from "../../../packages/ui/src";
import { EVENT_TO_SEND } from "../../../src/copy";
import { BlockButton } from "../../shell/account/block";
import { Styles } from "../../shell/styles";
import { clock, dayLabel } from "../../team/format";
import { Button } from "../../ui";
import { AnnouncementNotice } from "../game-announcements";
import { useComposer } from "./announcement-form";
import styles from "./announcement-form.css?url";
import { type AnnouncementChange, waitingForGame } from "./announcement-queue";
import { gameKey, todayKey } from "./data";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

/** A plate only when no two people have this name. */
const authorSign = (game: Game, by: string | null) => {
  const named = game.people.filter(({ name }) => name === by);
  return named.length === 1 ? (
    <Plate name={named[0]?.name} number={named[0]?.number} />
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

/** The unread announcement, a line of the page it is about. */
export function RallyNotice({
  game,
  now,
  home,
}: {
  game: Game;
  now: number;
  home?: boolean;
}) {
  // Who wrote it has read it: no strip tells them their own words.
  const me = game.people.find(({ id }) => id === game.viewer.personId)?.name;
  const mine =
    !!me && game.people.filter(({ name }) => name === me).length === 1;
  return (
    <AnnouncementNotice
      gameId={game.id}
      reader={readerOf(game, home)}
      announcements={
        mine
          ? game.announcements?.filter(({ by }) => by !== me)
          : game.announcements
      }
      now={now}
      timeZone={game.timeZone}
    />
  );
}

const CELLS = { lead: true, action: true, menu: true };

/** Everything the team has been told about this game, with the ways to add to it and to change it. */
export function RallyAnnouncements({ game, now }: { game: Game; now: number }) {
  const {
    announcements: { offline },
  } = useRallyQueues();
  const { write, composer } = useComposer(game, now);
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
  const notes = (game.announcements ?? []).filter(
    ({ gameId, audience, text }) =>
      gameId === game.id && audience === "team" && text.trim(),
  );
  const at = (seconds: number) =>
    dayLabel(seconds, Date.now() / 1000, game.timeZone) ===
    dayLabel(now, Date.now() / 1000, game.timeZone)
      ? clock(seconds, game.timeZone)
      : `${dayLabel(seconds, Date.now() / 1000, game.timeZone)}, ${clock(seconds, game.timeZone)}`;
  return (
    <Group name="Announcements">
      <Styles href={styles} />
      <div className="rally-announcement-form__told">
        {notes.length + pending.length > 0 ? (
          <RowList label="Announcements" cells={CELLS}>
            {notes.map((note) => (
              <ListRow
                key={note.id}
                item={note.id}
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
                      write({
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
                  item={opId}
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
            write({ ...target, action: "announcement-add", text: "" })
          }
        >
          Announce
        </Button>
      </div>
      {composer}
    </Group>
  );
}
