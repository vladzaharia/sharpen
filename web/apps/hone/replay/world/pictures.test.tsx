import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type Head,
  type Loaded,
  type PartName,
  sentHead,
  unpackPart,
} from "../../../../../src/team/coaching/record/form";
import { openRecord } from "../../../../../src/team/coaching/record/judge";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { filmUntil, movedBy, Switch } from "./pictures";

const head = sentHead(madeUp.head as unknown as Head);
const read = async () => {
  const loaded: Loaded = {};
  for (const [name, files] of Object.entries(madeUp.files)) {
    const minutes: Record<number, unknown> = {};
    for (const [n, text] of Object.entries(files))
      minutes[Number(n)] = await unpackPart(
        name as PartName,
        Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)).buffer,
        head,
      );
    loaded[name as PartName] = minutes;
  }
  return openRecord(head, loaded);
};

const markup = (more: Partial<Parameters<typeof Switch>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(Switch, {
      shown: "film",
      gap: false,
      three: true,
      loading: false,
      pick: () => {},
      ...more,
    }),
  );
const off = (html: string) => html.match(/<button[^>]*disabled/g)?.length ?? 0;

describe("the three pictures of a replay", () => {
  it("names three ways, the chosen one pressed", () => {
    const html = markup({ shown: "above" });
    expect(html.match(/<span>[^<]+/g)).toEqual([
      "<span>Film",
      "<span>From above",
      "<span>3D",
    ]);
    expect(html.match(/aria-pressed="true"[^>]*><span>([^<]+)/)?.[1]).toBe(
      "From above",
    );
    expect(off(html)).toBe(0);
  });

  it("leaves 3D out, without a word, on a device that cannot draw it", () => {
    const html = markup({ three: false });
    expect(html).not.toContain("3D");
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("keeps the labels and offers only film where nothing is known", () => {
    const html = markup({ gap: true, line: "Only film until 0:37" });
    expect(off(html)).toBe(2);
    expect(html).toContain("From above");
    expect(html).toContain("Only film until 0:37");
  });

  it("finds the next moment anybody is on the record", () => {
    const record = (from: number) =>
      ({
        present: (t: number) => ({ ids: t >= from ? [1] : [] }),
      }) as unknown as Parameters<typeof filmUntil>[0];
    expect(filmUntil(record(12.3), 10)).toBe(12.5);
    expect(filmUntil(record(500), 10)).toBeUndefined();
  });

  it("says how far a moved player stands from his place", async () => {
    const record = await read();
    const [id] = record.present(5).ids;
    if (id === undefined) throw new Error("The made-up record is empty.");
    const spot = record.show(id, 5);
    if (!spot) throw new Error("Nobody to move.");
    const at = [spot.x + 3, spot.y + 4] as [number, number];
    expect(movedBy(record, 5, { id, at })).toBe(5);
  });
});
