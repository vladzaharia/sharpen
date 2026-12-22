import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { media } from "../maps/model";

/** Words of a drawing keep a size to read, so the second line of two goes down with them.
 * A word its own flag stands on is left out. */
export function lettered(art: string) {
  return art
    .replaceAll(" · ", ", ")
    .replace(/<text[^>]*>Scoreboard<\/text>/g, "")
    .replace(
      /(<text x="([\d.]+)" y="([\d.]+)"[^>]*>[^<]*<\/text>)<text x="\2" y="([\d.]+)"/g,
      (all, first: string, x: string, y: string, under: string) => {
        const gap = Number(under) - Number(y);
        return gap > 0 && gap < 30
          ? `${first}<text class="is-under" x="${x}" y="${under}"`
          : all;
      },
    );
}

/** The drawing of a floor. It never changes while the app is open, and it is kept for a rink
 * without a signal. */
export const artQuery = (file: string) => ({
  queryKey: ["rinks-plan", file],
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const answer = await fetch(media(file), { signal });
    if (!answer.ok) throw new Error("The plan didn’t load.");
    return lettered(await answer.text());
  },
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  networkMode: "always" as const,
  retry: 1,
});

/** One tag of a drawing, built as an element, so nothing in it can run. */
const SHAPES = new Set(
  "g defs pattern path rect circle ellipse line polyline polygon text tspan title clipPath mask use".split(
    " ",
  ),
);
const names: Record<string, string> = { class: "className" };
const camel = (name: string) =>
  names[name] ??
  name.replace(/-([a-z])/g, (_, next: string) => next.toUpperCase());
function element(node: Element, key: number): ReactNode {
  const Tag = node.tagName as "g";
  if (!SHAPES.has(Tag)) return null;
  const attributes = Object.fromEntries(
    [...node.attributes]
      .filter(({ name }) => !/^on|^style$|:/i.test(name))
      .map(({ name, value }) => [camel(name), value]),
  );
  return (
    <Tag key={key} {...attributes}>
      {[...node.childNodes].map((child, i) =>
        child instanceof Element ? element(child, i) : child.textContent,
      )}
    </Tag>
  );
}

export function useArt(file?: string) {
  const read = useQuery({ ...artQuery(file ?? ""), enabled: Boolean(file) });
  const shapes = useMemo(() => {
    if (!read.data) return null;
    const { documentElement } = new DOMParser().parseFromString(
      read.data,
      "image/svg+xml",
    );
    return [...documentElement.children].map(element);
  }, [read.data]);
  return { shapes, failed: read.isError, again: read.refetch };
}
