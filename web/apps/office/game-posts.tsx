import {
  Bell,
  ClipboardCheck,
  type LucideIcon,
  Rows3,
  Send,
  Trophy,
} from "lucide-react";
import { Button, Group } from "../../../packages/ui/src";
import { OPEN_IN_DISCORD, POST_FAILED_LABEL } from "../../../src/copy";
import { calledOffKey, stamp } from "../../team/format";
import { GameLine } from "./game-row";
import type { OpenGame } from "./games-list";

const ICONS: Record<string, LucideIcon> = {
  checkin: ClipboardCheck,
  reminder: Bell,
  lineup: Rows3,
  result: Trophy,
};
const iconOf = (key: string) =>
  ICONS[key] ??
  Object.entries(ICONS).find(([part]) => key.includes(part))?.[1] ??
  Send;

type Post = OpenGame["posts"][number];

/** What was sent about the game, what is still to go and what went wrong. */
export function GamePosts({
  data,
  now,
  busy,
  retry,
}: {
  data: OpenGame;
  now: number;
  busy: boolean;
  retry: (key: string) => void;
}) {
  const off = calledOffKey(data.status) !== null;
  // A cancelled game lists what was posted; what was only planned is gone.
  const posts = off
    ? data.posts.filter((post) => post.state !== "planned")
    : data.posts;
  const mayRetry = (post: Post) =>
    post.state === "failed" &&
    post.retryable &&
    !off &&
    !data.seasonDeleted &&
    data.ends_at > now;
  const words = (post: Post) => {
    const at =
      post.at === null
        ? null
        : stamp(post.at, Date.now() / 1000, data.timeZone);
    if (post.state === "failed")
      return (
        <>
          <b data-tone="danger">{POST_FAILED_LABEL}</b>
          {post.error ? `. ${post.error}` : at && `, ${at}`}
        </>
      );
    if (post.state === "retrying")
      return (
        <>
          <b data-tone="warning">Retrying</b>
          {at && `, ${at}`}
        </>
      );
    if (post.state === "posted") return at ? `Sent ${at}` : "Sent";
    if (data.status === "final" || now > data.ends_at) return "Not posted";
    return at ?? "After final";
  };
  return (
    <Group
      heading="h3"
      name="Posts"
      none={posts.length === 0 && "None"}
      className="office-game__group"
    >
      {posts.length > 0 && (
        <ul className="office-game__lines" aria-label="Posts">
          {posts.map((post) => (
            <GameLine
              key={post.key}
              icon={iconOf(post.key)}
              name={post.label}
              line={words(post)}
              action={
                mayRetry(post) ? (
                  <Button disabled={busy} onClick={() => retry(post.key)}>
                    Retry
                    <span className="sr-only"> {post.label}</span>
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
                    <span className="sr-only"> {post.label}</span>
                  </a>
                ) : null
              }
            />
          ))}
        </ul>
      )}
    </Group>
  );
}
