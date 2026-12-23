import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { Button, Group } from "../../../../packages/ui/src";
import type { GameAnnouncement } from "../../../../src/team/announcements";
import { useChangeMotion } from "../../../brand/motion";
import { profileQuery } from "../../../client";
import { BlockButton } from "../../../shell/account/block";
import { useDismissal } from "../../announcement-dismissal";
import { unreadAnnouncements } from "../../announcement-notices";
import { AnnouncementText } from "../../game-announcements";
import { gameQuery } from "../api";
import { useView } from "./view";

/** What the Captains wrote about this game, and what of it is new to me. */
export function useNews() {
  const { data, team } = useView();
  const { hero, game, guildId, csrf } = data;
  const viewer = useQuery({ ...profileQuery(guildId), enabled: false }).data;
  const mine =
    team && hero.game.id === game.id && hero.game.teamId === game.teamId;
  const news = ((mine && hero.announcements) || []).filter(
    ({ gameId, audience, text }) =>
      gameId === game.id && audience === "team" && text.trim(),
  );
  const reader = {
    guild: guildId,
    team: game.teamId,
    viewer: viewer?.profile.discord_id ?? "",
    csrf,
    queryKey: gameQuery(guildId, game.id).queryKey,
  };
  const { local, dismiss } = useDismissal(reader, game.id);
  return { news, unread: unreadAnnouncements(news, local), dismiss };
}

/** The new ones one at a time. With none left, all of them stay to read. */
export function News() {
  const { data, now } = useView();
  const { game, guildId } = data;
  return (
    <NewsGroup
      {...useNews()}
      guild={guildId}
      timeZone={game.timeZone}
      now={now}
    />
  );
}

export function NewsGroup({
  news,
  unread,
  dismiss,
  guild,
  timeZone,
  now,
}: ReturnType<typeof useNews> & {
  guild: string;
  timeZone: string;
  now: number;
}) {
  const [first] = unread;
  const version = first && JSON.stringify([first.id, first.version]);
  const arrive = useChangeMotion<HTMLDivElement>(version ?? "", "receipt");
  const body = useRef<HTMLDivElement>(null);
  // Another message took the button away under the finger or the key.
  const attachButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button === document.activeElement)
        body.current?.focus({ preventScroll: true });
    };
  }, []);
  if (!news.length) return null;
  return (
    <Group
      className="stride-news"
      name={news.length === 1 ? "Announcement" : "Announcements"}
      fact={unread.length > 1 ? `${unread.length - 1} more` : undefined}
    >
      <div className="stride-news__at" ref={body} role="status" tabIndex={-1}>
        <div ref={arrive}>
          {(first ? [first] : news).map((note) => (
            <div key={note.id} className="stride-news__one">
              <AnnouncementText
                className="stride-news__said"
                announcement={note}
                timeZone={timeZone}
                now={now}
              />
              {!first && <Sender guild={guild} note={note} />}
            </div>
          ))}
        </div>
      </div>
      {first && (
        <div className="stride-news__do">
          <Button
            key={version}
            ref={attachButton}
            onClick={() => void dismiss(first)}
          >
            Dismiss
          </Button>
          <Sender guild={guild} note={first} />
        </div>
      )}
    </Group>
  );
}

function Sender({ guild, note }: { guild: string; note: GameAnnouncement }) {
  if (!note.canBlock) return null;
  return (
    <BlockButton
      guild={guild}
      name={note.by}
      target={{
        source: "announcement",
        announcementId: note.id,
        version: note.version,
      }}
    />
  );
}
