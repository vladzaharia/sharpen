import type { JSX } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Block,
  Climb,
  LineChange,
  Poster,
  Stack,
  Strip,
} from "../packages/ui/src/index";
import { Echo } from "../packages/ui/src/line-change";
import { posterShape, runOf } from "../packages/ui/src/poster";

const nothing = () => {};
const job = (id: string, pinned = false) => (
  <Block
    key={id}
    id={id}
    paint="accent"
    pinned={pinned}
    shut={{ sign: <svg />, name: `${id} waits`, fact: "8:30" }}
    opened={{ name: `${id} now` }}
  >
    <p>{id} body</p>
  </Block>
);
const stack = (open: string | null, ...jobs: (JSX.Element | false)[]) =>
  renderToStaticMarkup(
    <Stack label="Next" open={open} onOpen={nothing}>
      {jobs}
    </Stack>,
  );
const names = (html: string) =>
  [...html.matchAll(/ui-strip__name">([^<]+)</g)].map(([, name]) => name);

describe("Stack", () => {
  it("has a heading with a button for each job and one region", () => {
    const html = stack("one", job("one"), job("two"), job("three"));
    expect(html).toMatch(/^<section class="ui-stack" aria-label="Next"/);
    expect(html.match(/<h2[^>]*><button/g)).toHaveLength(3);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
    expect(html).toContain("one body");
    expect(html).not.toContain("two body");
  });
  it("names the region after the line that opened it", () => {
    const html = stack("one", job("one"), job("two"));
    const region =
      /<section class="ui-stack__body" id="([^"]+)" aria-labelledby="([^"]+)"/;
    const [, id, by] = region.exec(html) ?? [];
    expect(html).toContain(
      `id="${by}" aria-expanded="true" aria-controls="${id}"`,
    );
  });
  it("shows a job as the event while it is open", () => {
    expect(
      names(stack("two", job("one", true), job("two"), job("three"))),
    ).toEqual(["one waits", "two now", "three waits"]);
  });
  it("has no button when there is nothing else to open", () => {
    const html = stack("one", job("one"), false);
    expect(html).not.toContain("<button");
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("one body");
  });
  it("opens nothing while all are shut, and stays when it is empty", () => {
    expect(stack(null, job("one"), job("two"))).not.toContain("body");
    expect(stack("one")).toContain('aria-label="Next"');
  });
});

describe("Strip", () => {
  it("is a link or a button, and its sign says nothing", () => {
    const link = renderToStaticMarkup(
      <Strip paint="snow" sign={<svg />} name="Lineup" href="/lineup" />,
    );
    expect(link).toContain('<a class="ui-strip__press" href="/lineup">');
    expect(link).toMatch(/ui-strip__sign" aria-hidden="true"/);
    expect(
      renderToStaticMarkup(
        <Strip paint="snow" name="Lineup" onPress={nothing} />,
      ),
    ).toContain('<button type="button"');
  });
});

describe("Poster", () => {
  it("reads its lines as one sentence", () => {
    const html = renderToStaticMarkup(
      <Poster as="h2" lines={["Can you", "sub?"]} />,
    );
    expect(html.replace(/<[^>]+>/g, "").trim()).toBe("Can you sub?");
    expect(html).toContain("<h2");
  });
  it("knows how far its words run before anything is drawn", () => {
    // Drawn in the poster face these run 1.486 and 5.03.
    expect(runOf("8:30")).toBeCloseTo(1.486, 1);
    expect(runOf("Weather delay")).toBeGreaterThan(4.93);
    expect(runOf("Weather delay")).toBeLessThan(5.1);
    expect(runOf("Élan")).toBe(runOf("Elan"));
  });
  it("makes room for a tail, between the lines and under the last", () => {
    expect(posterShape(["Beer is", "on you"])).toMatchObject({
      line: 0.84,
      tail: 0.17,
    });
    expect(posterShape(["Any jersey", "will do"])).toMatchObject({
      line: 0.9,
      tail: 0,
    });
    expect(posterShape(["8:30"])).toMatchObject({ line: 0.8, tail: 0 });
  });
  it("takes a word as the least it has to fit", () => {
    const { word, run } = posterShape(["Weather delay"]);
    expect(word).toBe(runOf("Weather"));
    expect(run).toBeGreaterThan(word);
  });
});

describe("Climb", () => {
  it("is the element it is told to be", () => {
    expect(renderToStaticMarkup(<Climb as="h3">Who is in</Climb>)).toMatch(
      /^<h3 class="ui-climb">.*Who is in.*<\/h3>$/,
    );
  });
});

describe("LineChange", () => {
  it("names what is shown", () => {
    const html = renderToStaticMarkup(
      <LineChange id="kim" label="Kim, 1/2″">
        <p>Kim</p>
      </LineChange>,
    );
    expect(html).toContain('aria-label="Kim, 1/2″"');
  });
  const press = (at: number, x = 0, more: Partial<MouseEvent> = {}) => ({
    detail: 1,
    clientX: x,
    clientY: 0,
    timeStamp: at,
    target: null,
    ...more,
  });
  it("takes the second press of two for an echo, on the same place only", () => {
    const echo = new Echo();
    expect(echo.hears(press(1000))).toBe(false);
    echo.changed(1010);
    expect(echo.hears(press(1150, 8))).toBe(true);
    expect(echo.hears(press(1150, 80))).toBe(false);
    expect(echo.hears(press(1500, 80))).toBe(false);
  });
  it("does not hold a press after a change nobody pressed for", () => {
    const echo = new Echo();
    echo.changed(1000);
    expect(echo.hears(press(1010))).toBe(false);
    echo.changed(5000);
    expect(echo.hears(press(5010))).toBe(false);
  });
});
