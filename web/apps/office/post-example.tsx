import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, Hash } from "lucide-react";
import { type CSSProperties, Fragment, type ReactNode } from "react";
import { Failure } from "../../../packages/ui/src";
import { OPEN_IN_DISCORD, POST_EXAMPLE } from "../../../src/copy";
import type { ExamplePart, PostExample } from "../../../src/post-example";
import { get, workspaceKey } from "../../client";
import type { PageData } from "../../settings/data";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { stamp } from "../../team/format";
import { useWorkspace } from "../../workspace";
import css from "./post-example.css?url";

// Keys that never change: each part and line is drawn from one answer, in its order.
const keyed = <T,>(items: T[]) =>
  items.map((item, at) => ({ item, key: `${at}` }));

/** An emoji of the set, drawn from the bundled art; its word stands beside it. */
function Emoji({ name }: { name: string }) {
  return (
    <img
      className="office-post-example__emoji"
      src={`/emojis/files/${name.replace(/_[a-f\d]{6}$/, "")}.png`}
      alt=""
      onError={(event) => {
        event.currentTarget.hidden = true;
      }}
    />
  );
}

/** Bold and emoji, and a sign (or an underscore) after a backslash as itself; everything else is the text it is. */
export function rich(line: string): ReactNode {
  return keyed(
    line.split(/(\\[^A-Za-z0-9\s]|\*\*(?:\\.|[^*\\])+\*\*|<a?:\w+:\d+>)/),
  ).map(({ item, key }) => {
    const emoji = item.match(/^<a?:(\w+):\d+>$/);
    if (emoji) return <Emoji key={key} name={emoji[1] ?? ""} />;
    if (/^\*\*.+\*\*$/.test(item))
      return <strong key={key}>{rich(item.slice(2, -2))}</strong>;
    return (
      <Fragment key={key}>
        {/^\\[^A-Za-z0-9\s]$/.test(item) ? item.slice(1) : item}
      </Fragment>
    );
  });
}

/** Discord's lines: three headings, small text, and a text that is only a mention. */
const Words = ({ text }: { text: string }) => (
  <div className="office-post-example__words">
    {/^@[^\n]+$/.test(text) ? (
      <p>
        <span className="office-post-example__mention">{rich(text)}</span>
      </p>
    ) : (
      keyed(text.split("\n")).map(({ item, key }) => {
        const mark = item.match(/^(#{1,3}|-#) (.*)$/);
        const words = rich(mark?.[2] ?? item);
        return mark ? (
          <p key={key} data-mark={mark[1] === "-#" ? "small" : mark[1]?.length}>
            {words}
          </p>
        ) : (
          <p key={key}>{words}</p>
        );
      })
    )}
  </div>
);

const Picture = ({ src, alt }: { src: string; alt: string }) => (
  <img src={src} alt={alt} />
);

function Part({ part }: { part: ExamplePart }): ReactNode {
  switch (part.type) {
    case "box":
      return (
        <div
          className="office-post-example__box"
          style={
            part.accent === undefined
              ? undefined
              : ({
                  "--bar": `#${part.accent.toString(16).padStart(6, "0")}`,
                } as CSSProperties)
          }
          data-bar={part.accent === undefined ? undefined : ""}
        >
          <Parts parts={part.parts} />
        </div>
      );
    case "text":
      return <Words text={part.text} />;
    case "section":
      return (
        <div className="office-post-example__section">
          <Words text={part.text} />
          {part.image && <Picture {...part.image} />}
        </div>
      );
    case "gallery":
      return (
        <div
          className="office-post-example__gallery"
          data-count={Math.min(part.images.length, 4)}
        >
          {keyed(part.images).map(({ item, key }) => (
            <Picture key={key} {...item} />
          ))}
        </div>
      );
    case "separator":
      return <hr />;
    case "buttons":
      return (
        <div className="office-post-example__buttons">
          {keyed(part.buttons).map(({ item, key }) => (
            <span key={key} data-style={item.style}>
              {item.emoji && <Emoji name={item.emoji} />}
              {item.label}
              {item.style === LINK && <ExternalLink aria-hidden="true" />}
            </span>
          ))}
        </div>
      );
    case "select":
      return (
        <div className="office-post-example__select">
          <span>{part.label}</span>
          <ChevronDown aria-hidden="true" />
        </div>
      );
  }
}

/** Discord's number for a button that opens an address. */
const LINK = 5;

const Parts = ({ parts }: { parts: ExamplePart[] }) =>
  keyed(parts).map(({ item, key }) => <Part key={key} part={item} />);

/** Discord's own colours, not ours: each of the two is its light and its dark one. */
const DISCORD_COLORS = {
  "--chat": "light-dark(#fbfbfb, #1a1a1e)",
  "--card": "light-dark(#fff, #242429)",
  "--text": "light-dark(#2e2e34, #efeff1)",
  "--quiet": "light-dark(#6c6d76, #96979e)",
  "--line": "light-dark(rgb(108 109 118 / 0.2), rgb(151 151 159 / 0.16))",
  "--strong": "light-dark(rgb(108 109 118 / 0.36), rgb(151 151 159 / 0.28))",
  "--second": "light-dark(rgb(108 109 118 / 0.12), rgb(151 151 159 / 0.14))",
  "--mention": "light-dark(rgb(88 101 242 / 0.14), rgb(88 101 242 / 0.24))",
  "--mention-text": "light-dark(#4450c7, #c9cdfb)",
  "--field": "light-dark(rgb(0 0 0 / 0.06), rgb(0 0 0 / 0.16))",
  "--blurple": "#5865f2",
  "--yes": "#00863a",
  "--no": "#d22d39",
  "--on-solid": "#fff",
  "--face": "#101214",
} as CSSProperties;

/** A post in its channel, as Discord shows it: a picture with one name, with nothing in it to press. */
const Post = ({
  post,
  channel,
  timeZone,
  undated,
}: {
  post: NonNullable<PostExample["post"]>;
  channel?: string;
  timeZone: string;
  undated?: boolean;
}) => (
  <div
    className="office-post-example__post"
    style={DISCORD_COLORS}
    role="img"
    aria-label={POST_EXAMPLE.name}
  >
    {channel && (
      <p className="office-post-example__channel">
        <Hash aria-hidden="true" />
        <span>{channel}</span>
      </p>
    )}
    <div className="office-post-example__message">
      <span className="office-post-example__face">
        <img src="/app-icons/launcher/snow.svg" alt="" />
      </span>
      <p className="office-post-example__who">
        <strong>Sharpen</strong>
        <span>APP</span>
        {!undated && <time>{stamp(post.at, Date.now() / 1000, timeZone)}</time>}
      </p>
      <div className="office-post-example__parts">
        <Parts parts={post.parts} />
      </div>
    </div>
  </div>
);

const Sent = ({
  sent,
  data,
}: {
  sent: PostExample["out"];
  data: PostExample;
}) =>
  sent.length > 0 && (
    <section className="office-post-example__out">
      <h2>{POST_EXAMPLE.out}</h2>
      <ul>
        {sent.map((post) => (
          <li key={post.key}>
            <span>
              <strong>{post.label}</strong>
              <small>
                {post.messageId ? "Sent " : ""}
                {stamp(post.at, Date.now() / 1000, data.timeZone)}
              </small>
            </span>
            {post.channelId && post.messageId && (
              <a
                className="button"
                href={`https://discord.com/channels/${data.guildId}/${post.channelId}/${post.messageId}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`${OPEN_IN_DISCORD}: ${post.label}`}
              >
                {OPEN_IN_DISCORD}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

/**
 * The next post as Discord will get it, over when it goes out: in the third pane, or behind one
 * button where there is none. With nothing real to show there is only `fallback`.
 */
export function Example({
  values,
  otherwise,
  saved,
  channels,
  channel,
  out,
  below,
  heading,
  rowsOpen,
  fallback = null,
}: {
  values: Record<string, string>;
  /** Read instead when there is no post of this kind. */
  otherwise?: Record<string, string>;
  /** What is saved; the post is read again when it changes. */
  saved?: unknown;
  channels?: PageData["channels"];
  /** The channel picked in the form, where it is not saved yet. */
  channel?: string;
  /** Stands under the post in place of the answer's own times; `false` when it never goes out. */
  out?: ReactNode;
  fallback?: ReactNode;
  /** Names the post in the pane, where the form is about nothing else. A sheet has its title. */
  heading?: boolean;
  /** Each row of the page opens its own post, so the page needs no button for it. */
  rowsOpen?: boolean;
  /** Stands after the times. */
  below?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const { pane } = useFrame();
  const read = useQuery({
    queryKey: [...workspaceKey(guild), "post-example", values, saved],
    queryFn: async ({ signal }) => {
      const read = (asked: Record<string, string>) =>
        get<PostExample>("/api/settings", { guild, values: asked, signal });
      const first = await read(values);
      return first.post || !otherwise ? first : read(otherwise);
    },
    placeholderData: keepPreviousData,
  });
  const data = read.data;
  // Its place is held while the post is read, so that the page does not move when it comes.
  const failed = read.isError && !data;
  if (!read.isPending && !failed && !data?.post && !data?.out.length && !out)
    return fallback;
  const to = channel || data?.post?.channelId;
  const name = channels?.find((one) => one.id === to)?.name;
  return (
    <Touches
      of={POST_EXAMPLE.title}
      title={POST_EXAMPLE.title}
      opener={POST_EXAMPLE.look}
      beside={rowsOpen}
    >
      <Styles href={css} />
      <div className="office-post-example">
        {data?.post && (
          <section>
            {(data.post.sample || (heading && pane)) && (
              <h2>
                {data.post.sample ? POST_EXAMPLE.sample : POST_EXAMPLE.title}
              </h2>
            )}
            <Post
              post={data.post}
              channel={name}
              timeZone={data.timeZone}
              undated={out === false}
            />
          </section>
        )}
        {failed && (
          <Failure error={read.error} retry={() => void read.refetch()} />
        )}
        {/* What stands under the post waits for it, so it starts where it stays. Without a signal
            nothing is coming, and it stands at once. */}
        {!read.isLoading && (
          <>
            {out ?? (data && <Sent sent={data.out} data={data} />)}
            {below}
          </>
        )}
      </div>
    </Touches>
  );
}
