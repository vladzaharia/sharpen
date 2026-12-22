import assert from "node:assert/strict";

/** No line runs over its measure and no word is broken, at any width. */
export async function check({ page }) {
  const { height } = page.viewportSize();
  for (const width of [320, 333, 390, 767, 768, 1099, 1100, 1440, 2560]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () =>
        new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
    );
    const wrong = await page.evaluate(() =>
      [...document.querySelectorAll(".ui-poster__line")].flatMap((line) => {
        const room = line.closest(".ui-poster").getBoundingClientRect();
        const words = [...line.firstChild.data.matchAll(/\S+/g)];
        return words.flatMap(({ 0: word, index }) => {
          const range = document.createRange();
          range.setStart(line.firstChild, index);
          range.setEnd(line.firstChild, index + word.length);
          const rects = range.getClientRects();
          if (rects.length > 1) return [`${word} is broken`];
          return rects[0].right > room.right + 1
            ? [`${word} ends ${rects[0].right - room.right}px outside`]
            : [];
        });
      }),
    );
    assert.deepEqual(wrong, [], `at ${width}px`);
  }
}
