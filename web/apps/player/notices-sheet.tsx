import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useRef } from "react";
import { Empty, Failure, IconButton, Pending } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { wearOf } from "../../../packages/ui/src/wear";
import type { PlayerHome } from "../../../src/player/views";
import { Crest } from "../../brand";
import { profileQuery } from "../../client";
import { Bell } from "../../parts/season/pictures";
import { playerPaths } from "../../routes";
import type { SideProps } from "../../shell/area";
import { Task } from "../../shell/side";
import { useWorkspace } from "../../workspace";
import {
  type Reader,
  useDismissal,
  useDismissed,
} from "../announcement-dismissal";
import { homeQuery, meQuery, type Read } from "./api";
import { strideNotices } from "./notices";
import styles from "./notices.css?url";
import { clubSearch, opponentTeam, ownTeam } from "./shared";

/** The announcements of the next game, for this reader. */
function useReader(guild: string, read?: Read<PlayerHome>) {
  const profile = useQuery({ ...profileQuery(guild), enabled: false }).data;
  const { game } = read?.hero ?? {};
  const reader: Reader = {
    guild,
    viewer: profile?.profile.discord_id ?? "",
    team: game?.teamId ?? "",
    csrf: read?.csrf ?? "",
    queryKey: homeQuery(guild).queryKey,
  };
  return [reader, game?.id ?? ""] as const;
}

/** How much is new, from the read of the home page. */
export function useNoticeCount(guild: string, read?: Read<PlayerHome>) {
  const local = useDismissed(...useReader(guild, read));
  return read ? strideNotices(read, local, read.now).length : 0;
}

/** Opened from the bell, beside whichever page. */
export function NoticesSide({ onClose }: SideProps) {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild)).data;
  return (
    <StrideNotices
      guild={guild}
      enabled={!me || !!me.personId}
      onClose={onClose}
    />
  );
}

/** The header itself reads nothing, so this does. */
function StrideNotices({
  guild,
  enabled,
  onClose,
}: {
  guild: string;
  enabled: boolean;
  onClose(): void;
}) {
  const home = useQuery({ ...homeQuery(guild), enabled });
  const read = home.data?.guildId === guild ? home.data : undefined;
  const [reader, gameId] = useReader(guild, read);
  const { local, dismiss } = useDismissal(reader, gameId);
  const list = read ? strideNotices(read, local, read.now) : [];
  const box = useRef<HTMLDivElement>(null);
  return (
    <Task title="Notices" paint="snow" onClose={onClose}>
      <link rel="stylesheet" href={styles} precedence="player" />
      <div className="stride-notices" ref={box} tabIndex={-1}>
        {enabled && !read ? (
          home.isError || home.isPaused ? (
            <Failure
              error={home.error ?? undefined}
              retry={() => void home.refetch()}
            />
          ) : (
            <Pending />
          )
        ) : list.length === 0 ? (
          <div className="stride-notices__none">
            <Empty
              poster
              action={
                <Link
                  className={buttonClass({ variant: "primary" })}
                  to={playerPaths.schedule}
                  search={clubSearch(guild)}
                >
                  Calendar
                </Link>
              }
            >
              Nothing new
            </Empty>
            <Bell />
          </div>
        ) : (
          <ul>
            {list.map(({ id, game, text, when, note }) => (
              <li key={id} data-wear={wearOf(id)}>
                <Crest
                  decorative
                  size={30}
                  team={note ? ownTeam(game) : opponentTeam(game)}
                />
                <div>
                  <b dir="auto">{text}</b>
                  <small>{when}</small>
                </div>
                <Link
                  className="button button--secondary"
                  to={playerPaths.game}
                  params={{ gameId: game.id }}
                  search={clubSearch(guild)}
                  aria-label={note ? undefined : `Answer, ${text}`}
                >
                  {note ? "See game" : "Answer"}
                </Link>
                {note && reader.viewer && (
                  <IconButton
                    variant="quiet"
                    label={`Put away, ${text}`}
                    onClick={() => {
                      box.current?.focus({ preventScroll: true });
                      void dismiss(note);
                    }}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Task>
  );
}
