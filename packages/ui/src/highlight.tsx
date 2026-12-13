import type { ReactNode } from "react";

/** Match literal text, then slice the original so casing and whitespace survive. */
export function Highlight({
  children,
  query,
  caseSensitive = false,
}: {
  children: string;
  query: string | readonly string[];
  caseSensitive?: boolean;
}) {
  const terms = typeof query === "string" ? [query] : query;
  const pattern = terms
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  if (!pattern) return children;

  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of children.matchAll(
    new RegExp(pattern, caseSensitive ? "gu" : "giu"),
  )) {
    parts.push(children.slice(offset, match.index));
    parts.push(
      <mark className="ui-match" key={match.index}>
        {match[0]}
      </mark>,
    );
    offset = match.index + match[0].length;
  }
  parts.push(children.slice(offset));
  return <>{parts}</>;
}
