import assert from "node:assert/strict";
import { openAccount } from "../account-controls.mjs";

/** Words that wrap between letters, or run past the page, in anything that says or does something. */
const squeezed = (page) =>
  page.evaluate(() => {
    const main = document.querySelector(".shell-shell__main");
    const edge = main.getBoundingClientRect();
    const out = [];
    for (const node of main.querySelectorAll(
      "h2, button, a[href], .facts-row > *",
    )) {
      if (!node.checkVisibility()) continue;
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walker.nextNode()) texts.push(walker.currentNode);
      for (const text of texts) {
        for (const { 0: word, index } of text.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(text, index);
          range.setEnd(text, index + word.length);
          const rects = [...range.getClientRects()].filter((r) => r.width);
          if (!rects.length) continue;
          const lines = new Set(rects.map((r) => Math.round(r.top / 4)));
          if (lines.size > 1) out.push(`broken "${word}"`);
          else if (rects.some((r) => r.right > edge.right + 1))
            out.push(`cut off "${word}"`);
        }
      }
    }
    return out;
  });

const sheet = (p, name) =>
  p.getByRole("heading", { name, exact: true }).last().waitFor();
const SIDES = {
  none: async () => {},
  "sub list": async (p) => {
    await p.getByRole("link", { name: "Sub list" }).last().click();
    await sheet(p, "Sub list");
  },
  games: async (p) => {
    await p.getByRole("button", { name: "Games" }).last().click();
    await sheet(p, "Games");
  },
  "add game": async (p) => {
    await p.getByRole("button", { name: "Add game" }).click();
    await p
      .getByRole("dialog", { name: "Add game" })
      .or(p.getByRole("region", { name: "Add game" }))
      .waitFor();
  },
  account: openAccount,
};

/** No game coming: the page's facts and ways on keep whole words at every width, with and
 * without each side it can have, and with text twice as large. */
export async function run(h, size) {
  const { open, url, shot } = h;
  if (size[0] !== "desktop") return;
  const found = [];
  for (const [side, openSide] of Object.entries(SIDES)) {
    for (const width of [1100, 1280, 1440, 320, 390, 820, 1600]) {
      const t = await open(["desktop", width, 900], (s) => {
        s.games = [];
      });
      const p = t.page;
      await p.goto(url());
      await p.getByRole("heading", { name: "No upcoming games" }).waitFor();
      await openSide(p);
      for (const zoom of ["100%", "200%"]) {
        await p.evaluate(async (value) => {
          document.documentElement.style.fontSize = value;
          await document.fonts.ready;
        }, zoom);
        const bad = await squeezed(p);
        if (bad.length)
          found.push(`${side} ${width} ${zoom}: ${bad.join(", ")}`);
        if (zoom === "100%" && width >= 1100 && width <= 1440)
          await shot(t, `bye-${side.replace(" ", "-")}-${width}`);
      }
      await t.context.close();
    }
  }
  assert.deepEqual(found, []);
}
