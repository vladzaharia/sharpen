/**
 * Forward scanning of HTML from another site. A pattern that looks for a tag and its end in one go starts over at
 * every unfinished tag, so its work grows with the square of the page. Here every search goes on from where the last
 * one ended and stops at the first tag or close that never comes: the work is in proportion to the page.
 */

export type StartTag = {
  /** The tag itself, from `<` to `>`. */
  tag: string;
  index: number;
  /** The position after the `>`. */
  end: number;
};

export type Element = StartTag & {
  inner: string;
  /** The position after the closing tag. */
  close: number;
};

/** The start tags of `name` (a pattern source, such as `t[hd]`), in order. */
export function* startTags(html: string, name: string): Generator<StartTag> {
  const open = new RegExp(`<${name}\\b`, "gi");
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const gt = html.indexOf(">", open.lastIndex);
    if (gt < 0) return;
    open.lastIndex = gt + 1;
    yield { tag: html.slice(m.index, gt + 1), index: m.index, end: gt + 1 };
  }
}

/**
 * The elements of `name` whose start tag `accept` takes, each up to the first closing tag after it. An element
 * holds what follows it: a tag inside one already given is not given again.
 */
export function* elements(
  html: string,
  name: string,
  accept: (tag: string) => boolean = () => true,
): Generator<Element> {
  const closing = new RegExp(`</${name}>`, "gi");
  let consumed = 0;
  for (const start of startTags(html, name)) {
    if (start.index < consumed || !accept(start.tag)) continue;
    closing.lastIndex = start.end;
    const end = closing.exec(html);
    if (!end) return;
    consumed = closing.lastIndex;
    yield {
      ...start,
      inner: html.slice(start.end, end.index),
      close: consumed,
    };
  }
}

export function firstElement(
  html: string,
  name: string,
  accept?: (tag: string) => boolean,
): Element | undefined {
  return elements(html, name, accept).next().value ?? undefined;
}

/** A sticky pattern tried at one position. */
export function matchAt(
  pattern: RegExp,
  text: string,
  index: number,
): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

/** The values a start tag gives for `name="…"`. */
export const attributes = (tag: string, name: string): string[] =>
  [...tag.matchAll(new RegExp(`${name}="([^"]*)"`, "gi"))].map(
    (m) => m[1] as string,
  );

export const hasClass = (tag: string, name: string): boolean => {
  const word = new RegExp(`\\b${name}\\b`, "i");
  return attributes(tag, "class").some((value) => word.test(value));
};

/** The first link whose href `pattern` takes. */
export function findLink(
  html: string,
  pattern: RegExp,
): { tag: string; href: string; match: RegExpExecArray } | undefined {
  for (const { tag } of startTags(html, "a"))
    for (const href of attributes(tag, "href")) {
      const match = pattern.exec(href);
      if (match) return { tag, href, match };
    }
}

/** The cells of one row. */
export const cellsOf = (row: string): string[] =>
  [...elements(row, "td")].map((cell) => cell.inner);

/** The bodies of rows that hold no row of their own: a layout table's outer row is skipped, its inner rows are read. */
export function leafRows(html: string): string[] {
  const token = /<tr\b|<\/tr>/gi;
  const rows: string[] = [];
  let start = -1;
  for (let m = token.exec(html); m; m = token.exec(html)) {
    if (m[0].startsWith("</")) {
      if (start >= 0) rows.push(html.slice(start, m.index));
      start = -1;
      continue;
    }
    const gt = html.indexOf(">", token.lastIndex);
    if (gt < 0) break;
    start = gt + 1;
    token.lastIndex = start;
  }
  return rows;
}

/** The bodies of rows that may be left unclosed: each ends at its close, the next row or the end of the page. */
export function openRows(html: string): string[] {
  const boundary = /<\/tr>|<tr\b/gi;
  const rows: string[] = [];
  for (const row of startTags(html, "tr")) {
    boundary.lastIndex = row.end;
    rows.push(html.slice(row.end, boundary.exec(html)?.index ?? html.length));
  }
  return rows;
}
