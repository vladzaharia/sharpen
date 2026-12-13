import { type ReactNode, useMemo } from "react";
import { type EditorEmoji, emojiIndex } from "./editor-emoji.js";
import { CodeBlock, InlineCode } from "./readable-code.js";

// A small text grammar. Never interpret attributes, destinations or embeds.
// Consume each atom once. Formatting cannot cross a line or nest in code.
const atom =
  /`[^`\n]+`|<[^<>\n]*>|https?:\/\/[^\s]+|\*\*[^*\n]+\*\*|(?<![\w])_[^_\n]+_(?![\w])|~~[^~\n]+~~|:[\w+-]{1,32}:/g;
function inline(text: string, emojis?: ReadonlyMap<string, EditorEmoji>) {
  const parts: ReactNode[] = [];
  let pos = 0;
  for (const match of text.matchAll(atom)) {
    const start = match.index;
    if (start > pos) parts.push(text.slice(pos, start));
    const token = match[0];
    const inner = token.slice(1, -1);
    switch (token[0]) {
      case "`":
        parts.push(<InlineCode key={start}>{inner}</InlineCode>);
        break;
      case "*":
        parts.push(<strong key={start}>{token.slice(2, -2)}</strong>);
        break;
      case "_":
        parts.push(<em key={start}>{inner}</em>);
        break;
      case "~":
        parts.push(<del key={start}>{token.slice(2, -2)}</del>);
        break;
      case ":": {
        const emoji = emojis?.get(inner);
        parts.push(
          emoji ? (
            <span role="img" key={start} aria-label={emoji.label}>
              {emoji.symbol}
            </span>
          ) : (
            token
          ),
        );
        break;
      }
      default:
        parts.push(token);
    }
    pos = start + token.length;
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

const block = /^(#{1,3}|>|[-*]|\d{1,9}\.) +/;
function blocks(text: string, emojis: ReadonlyMap<string, EditorEmoji>) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const result: ReactNode[] = [];
  let cursor = 0;
  while (cursor < lines.length) {
    const start = cursor;
    const line = lines[cursor++] ?? "";
    if (!line.trim()) continue;
    if (/^```[\w+-]*\s*$/.test(line)) {
      const end = lines.indexOf("```", cursor);
      if (end < 0) {
        result.push(<p key={start}>{lines.slice(start).join("\n")}</p>);
        break;
      }
      result.push(
        <CodeBlock key={start} caption={line.slice(3).trim() || undefined}>
          {lines.slice(cursor, end).join("\n")}
        </CodeBlock>,
      );
      cursor = end + 1;
      continue;
    }
    const marker = block.exec(line);
    const kind = marker?.[1];
    if (kind?.startsWith("#")) {
      const Heading = kind === "#" ? "h3" : kind === "##" ? "h4" : "h5";
      result.push(
        <Heading key={start}>{inline(line.slice(marker?.[0].length))}</Heading>,
      );
    } else if (kind && kind !== ">") {
      const numbered = kind.endsWith(".");
      const List = numbered ? "ol" : "ul";
      const prefix = numbered ? /^\d{1,9}\. +/ : /^[-*] +/;
      const rows: ReactNode[] = [];
      let row = start;
      while (row < lines.length) {
        const item = lines[row] ?? "";
        if (!prefix.test(item)) break;
        rows.push(
          <li key={row}>{inline(item.replace(prefix, ""), emojis)}</li>,
        );
        row++;
      }
      cursor = row;
      result.push(
        <List
          key={start}
          start={numbered ? Math.max(1, Number.parseInt(kind, 10)) : undefined}
        >
          {rows}
        </List>,
      );
    } else {
      const Tag = kind === ">" ? "blockquote" : "p";
      const body = [line.replace(/^> +/, "")];
      while (cursor < lines.length) {
        const next = lines[cursor] ?? "";
        if (
          kind === ">"
            ? !/^> +/.test(next)
            : !next.trim() || block.test(next) || next.startsWith("```")
        )
          break;
        body.push(next.replace(/^> +/, ""));
        cursor++;
      }
      result.push(<Tag key={start}>{inline(body.join("\n"), emojis)}</Tag>);
    }
  }
  return result;
}

export function Markdown({
  children,
  emojis,
  label,
  empty = "No text.",
}: {
  children: string;
  label?: string;
  emojis?: readonly EditorEmoji[];
  empty?: ReactNode;
}) {
  const nodes = useMemo(
    () => blocks(children, emojiIndex(emojis)),
    [children, emojis],
  );
  return (
    <section className="ui-markdown" aria-label={label}>
      {nodes.length ? nodes : <p>{empty}</p>}
    </section>
  );
}
