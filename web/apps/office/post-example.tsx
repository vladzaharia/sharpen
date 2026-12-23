import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { OPEN_IN_DISCORD, POST_EXAMPLE } from "../../../src/copy";
import type { ExamplePart, PostExample } from "../../../src/post-example";
import { get, workspaceKey } from "../../client";
import type { PageData } from "../../settings/data";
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

/** Bold and emoji; everything else is shown as the text it is. */
function rich(line: string) {
  return keyed(line.split(/(\*\*[^*]+\*\*|<a?:\w+:\d+>)/)).map(
    ({ item, key }) => {
      const emoji = item.match(/^<a?:(\w+):\d+>$/);
      if (emoji) return <Emoji key={key} name={emoji[1] ?? ""} />;
      if (item.startsWith("**") && item.endsWith("**"))
        return <strong key={key}>{item.slice(2, -2)}</strong>;
      return <Fragment key={key}>{item}</Fragment>;
    },
  );
}

const Words = ({ text }: { text: string }) => (
  <div>
    {keyed(text.split("\n")).map(({ item, key }) => {
      const mark = item.match(/^(#{1,3}|-#) (.*)$/);
      const kind = !mark ? "line" : mark[1] === "-#" ? "small" : "head";
      return (
        <p key={key} className={`office-post-example__${kind}`}>
          {rich(mark ? (mark[2] ?? "") : item)}
        </p>
      );
    })}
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
              : {
                  borderInlineStartColor: `#${part.accent.toString(16).padStart(6, "0")}`,
                }
          }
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
        <div className="office-post-example__gallery">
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

const Parts = ({ parts }: { parts: ExamplePart[] }) =>
  keyed(parts).map(({ item, key }) => <Part key={key} part={item} />);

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
                {stamp(post.at, data.timeZone)}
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
  /** Stands under the post in place of the answer's own times. */
  out?: ReactNode;
  fallback?: ReactNode;
  /** Stands after the times. */
  below?: ReactNode;
}) {
  const { guild } = useWorkspace();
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
  if (!read.isPending && !data?.post && !data?.out.length && !out)
    return fallback;
  const to = channel || data?.post?.channelId;
  const name = channels?.find((one) => one.id === to)?.name;
  return (
    <Touches of={POST_EXAMPLE.title} title={POST_EXAMPLE.title}>
      <Styles href={css} />
      <div className="office-post-example">
        {data?.post && (
          <figure aria-label={POST_EXAMPLE.name}>
            {name && <figcaption># {name}</figcaption>}
            <Parts parts={data.post.parts} />
          </figure>
        )}
        {!read.isPending && (
          <>
            {out ?? (data && <Sent sent={data.out} data={data} />)}
            {below}
          </>
        )}
      </div>
    </Touches>
  );
}
