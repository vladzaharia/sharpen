import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Block, ListRow, RowList } from "../packages/ui/src";
import { WEARS, wearOf } from "../packages/ui/src/wear";

const sheets = import.meta.glob<string>("./themes/*/theme.css", {
  query: "?raw",
  import: "default",
  eager: true,
});

type Item = { id: string; name: string };
const items: Item[] = Array.from({ length: 40 }, (_, at) => ({
  id: `game-${1000 + at * 7}`,
  name: `Game ${at}`,
}));

/** What each item of a list wears, by its name. */
function wornIn(list: Item[], opened?: string) {
  const page = renderToStaticMarkup(
    <RowList label="Games">
      {list.flatMap(({ id, name }) => [
        <ListRow key={id} item={id} name={name} />,
        // An open item puts something between its neighbors.
        ...(id === opened ? [<li key="open">Details</li>] : []),
      ])}
    </RowList>,
  );
  return new Map(
    [...page.matchAll(/<li[^>]*data-wear="(\d+)".*?name">([^<]+)/g)].map(
      ([, wear, name]) => [name, wear],
    ),
  );
}

describe("what an item wears", () => {
  const plain = wornIn(items);

  it("stays when an item opens and closes", () => {
    expect(plain.size).toBe(items.length);
    for (const { id } of items.slice(0, 5))
      expect(wornIn(items, id)).toEqual(plain);
    expect(wornIn(items)).toEqual(plain);
  });

  it("stays when the list is filtered, sorted or grows", () => {
    const few = items.filter((_, at) => at % 3 === 0);
    for (const [name, wear] of wornIn(few)) expect(plain.get(name)).toBe(wear);
    expect(wornIn(few).size).toBe(few.length);
    expect([...wornIn(items.toReversed())].reverse()).toEqual([...plain]);
    const longer = wornIn([{ id: "game-9", name: "New" }, ...items]);
    for (const [name, wear] of plain) expect(longer.get(name)).toBe(wear);
  });

  it("is the same for one game in every list", () => {
    const id = "9f2c-41";
    for (const said of [`game-${id}`, `week:${id}`, `game ${id}`])
      expect(wearOf(said)).toBe(wearOf(id));
    // A name of letters only is left whole.
    expect(wearOf("next")).not.toBe(wearOf("bench"));
    const block = renderToStaticMarkup(
      <Block id={`game-${id}`} paint="steel" shut={{ name: "Game" }}>
        Details
      </Block>,
    );
    expect(block).toContain(`data-wear="${wearOf(id)}"`);
  });

  it("uses every number, about equally often", () => {
    const worn = Array.from({ length: 1200 }, (_, at) => wearOf(`game-${at}`));
    for (let of = 0; of < WEARS; of++)
      expect(worn.filter((number) => number === of).length).toBeGreaterThan(60);
  });

  it("is never chosen by a place", () => {
    expect(Object.keys(sheets).length).toBeGreaterThan(10);
    // Only marks of a fixed number may count: the bar's slats, the four stripes of
    // Home, the pieces of a drawing and the menu's own places, which stand in one order
    // (what a search finds there has a role and keeps its own).
    const fixed =
      /(?:\.shell-bar__slats > i|\.home-apps__stripe|(?:^|\s)> i|\.shell-everything li\[data-wear\]:not\(\[role\]\))$/;
    for (const [file, css] of Object.entries(sheets))
      for (const { index } of css.matchAll(
        /:nth-(?:child|of-type|last-child|last-of-type)\(/g,
      )) {
        // Back to where its selector starts: a search from every letter of a drawing takes seconds.
        const start = Math.max(
          ...["{", "}", ","].map((sign) => css.lastIndexOf(sign, index)),
        );
        const before = css.slice(start + 1, index).replace(/\s+/g, " ");
        expect(before.trim(), file).toMatch(fixed);
      }
  });
});
