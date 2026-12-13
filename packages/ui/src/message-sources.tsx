import { X } from "lucide-react";
import { IconButton } from "./buttons.js";
import { Disclosure } from "./sections.js";

export type ChatAttachment = {
  id: string;
  name: string;
  size?: number;
  href?: string;
};
export type ChatSource = {
  title: string;
  href: string;
  quote?: string;
};

// A source or file name can arrive with an untrusted message. Treat
// unsupported schemes as plain text and never fetch a preview.
function link(href: string | undefined) {
  return href && /^(?:https?:\/\/|#|\/(?!\/)|\.{1,2}\/)/i.test(href)
    ? href
    : undefined;
}

function bytes(size: number) {
  if (size < 1024) return `${size} ${size === 1 ? "byte" : "bytes"}`;
  if (size < 1048576) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1048576).toFixed(1)} MB`;
}

export function Attachments({
  items,
  onRemove,
  disabled,
}: {
  items: readonly ChatAttachment[];
  onRemove?: (index: number) => void;
  disabled?: boolean;
}) {
  if (!items.length) return null;
  return (
    <ul
      aria-label="Attachments"
      className="ui-chat-files"
      // biome-ignore lint/a11y/noRedundantRoles: Keep list semantics in WebKit when markers are hidden.
      role="list"
    >
      {items.map(({ id, name, size, href }, index) => {
        const url = link(href);
        return (
          <li key={id}>
            <div>
              {url ? <a href={url}>{name}</a> : <span>{name}</span>}
              {size != null && Number.isFinite(size) && size >= 0 && (
                <small>{bytes(size)}</small>
              )}
            </div>
            {onRemove && (
              <IconButton
                label={`Remove ${name}`}
                variant="quiet"
                disabled={disabled}
                onClick={() => onRemove(index)}
              >
                <X size={17} aria-hidden />
              </IconButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Citation({
  source,
  number,
}: {
  source: ChatSource;
  number: number;
}) {
  const href = link(source.href);
  if (!href || !Number.isInteger(number) || number < 1)
    return <cite>{source.title}</cite>;
  return (
    <a
      className="ui-citation"
      href={href}
      aria-label={`Source ${number}, ${source.title}`}
    >
      {number}
    </a>
  );
}

export function Sources({
  items,
  label = "Sources",
}: {
  items: readonly ChatSource[];
  label?: string;
}) {
  if (!items.length) return null;
  return (
    <Disclosure className="ui-chat-sources" summary={label}>
      <ol aria-label={label}>
        {items.map(({ title, href, quote }) => {
          const url = link(href);
          return (
            <li key={href}>
              {url ? <a href={url}>{title}</a> : <cite>{title}</cite>}
              {quote && <blockquote>{quote}</blockquote>}
            </li>
          );
        })}
      </ol>
    </Disclosure>
  );
}
