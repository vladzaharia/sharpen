import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, playerUrl } from "./fixture.mjs";

// The Calendar's week board shows its plates, by their boxes and by their pixels. WebKit once
// left every row that held one unpainted: a grid item of 0 height, after plates came in late.
const SIZES = [
  [390, 844],
  [820, 1180],
  [1100, 800],
  [1440, 900],
];
/** Loads at each width, taking turns at the motion setting and at `day=` in the address. */
const LOADS = Number(process.env.SHARPEN_BOARD_LOADS) || 4;
const PLATES = ".calendar-week-board__mark, .calendar-week-board__plan";

/** The plates have come in, and every one has a row to stand in and pixels of its own. */
async function shown(page, said) {
  const plates = page.locator(PLATES);
  await plates.first().waitFor({ state: "attached" });
  await page.evaluate(() =>
    Promise.all(
      document
        .querySelector(".calendar-week-board")
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished),
    ),
  );
  const boxes = await plates.evaluateAll((all) =>
    all.map((plate) => {
      const { x, y, width, height } = plate.getBoundingClientRect();
      const row = plate.parentElement.getBoundingClientRect().height;
      return { name: plate.ariaLabel, row, clip: { x, y, width, height } };
    }),
  );
  for (const { name, row, clip } of boxes)
    assert.ok(row >= 24 && clip.height >= 20, `${said}: ${name} has no room`);
  const pictures = () =>
    Promise.all(boxes.map(({ clip }) => page.screenshot({ clip })));
  const drawn = await pictures();
  const hide = (hidden) =>
    plates.evaluateAll((all, visibility) => {
      for (const plate of all) plate.style.visibility = visibility;
    }, hidden);
  await hide("hidden");
  const empty = await pictures();
  await hide("");
  boxes.forEach(({ name }, index) => {
    assert.ok(
      !drawn[index].equals(empty[index]),
      `${said}: ${name} is not painted`,
    );
  });
}

export default async function check({ browser, origin }) {
  for (const [width, height] of SIZES)
    for (let load = 0; load < LOADS; load++) {
      const reducedMotion = load % 2 ? "no-preference" : "reduce";
      const day = load % 4 < 2 ? "&day=2026-12-11" : "";
      const said = `${width}, ${reducedMotion}${day}, load ${load + 1}`;
      const page = await browser.newPage({
        viewport: { width, height },
        reducedMotion,
      });
      try {
        await fixtureMedia(page);
        await mockPlayer(page, origin, {
          today: "2026-12-10",
          scheduleNow: true,
        });
        await page.goto(`${playerUrl(origin, "/schedule")}&mode=all${day}`);
        await shown(page, said);
        const main = page.getByRole("main");
        await main.getByRole("button", { name: "Next week" }).click();
        await main.getByRole("button", { name: "Previous week" }).click();
        await shown(page, `${said}, a week on and back`);
      } finally {
        await page.context().close();
      }
    }
}
