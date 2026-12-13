import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

async function venues(page) {
  const plan = page.getByRole("group", { name: "Rink access", exact: true });
  // Firefox crashes in evaluateAll on selectors chained from getByRole("group").
  const pins = page.locator(".ui-venue-plan button.ui-venue-pin");
  const list = page.locator(".ui-venue-key input[type=radio]");
  await pins.first().waitFor();
  assert.match(
    await pins.first().getAttribute("aria-label"),
    /^1\. Show Players’ entrance/,
  );
  assert.ok(await list.nth(2).isChecked());
  await pins.first().click();
  assert.ok(await list.first().isChecked());
  await list.first().press("ArrowDown");
  await focused(page, list.nth(1));
  assert.ok(await list.nth(1).isChecked());
  assert.ok(
    await plan.locator("[data-active]").filter({ hasText: "2" }).count(),
  );
  const stage = plan.locator(".ui-venue-plan");
  const verifyTargets = async () => {
    const rects = await pins.evaluateAll((buttons) =>
      buttons.map((b) => ({
        ...b.getBoundingClientRect().toJSON(),
        dotWidth: b.firstElementChild.offsetWidth,
        dotHeight: b.firstElementChild.offsetHeight,
        fits:
          b.firstElementChild.scrollWidth <=
          b.firstElementChild.clientWidth + 1,
      })),
    );
    for (const [i, rect] of rects.entries()) {
      assert.ok(rect.width >= 44 && rect.height >= 44, "Map targets");
      assert.equal(rect.dotWidth, rect.dotHeight, "Round map markers");
      assert.ok(rect.fits && rect.dotWidth >= 30, "Readable numbers");
      for (const other of rects.slice(i + 1)) {
        assert.ok(
          other.right <= rect.left ||
            rect.right <= other.left ||
            other.bottom <= rect.top ||
            rect.bottom <= other.top,
          "Shared targets",
        );
      }
    }
  };
  await verifyTargets();
  await stage.evaluate((node) => (node.style.inlineSize = "140px"));
  const clustered = plan.locator("[data-shared]").first();
  await clustered.waitFor();
  await verifyTargets();
  await clustered.press("Enter");
  const first = await list.evaluateAll((nodes) =>
    nodes.findIndex((n) => n.checked),
  );
  await clustered.press("Enter");
  assert.notEqual(
    await list.evaluateAll((nodes) => nodes.findIndex((n) => n.checked)),
    first,
  );
  await stage.evaluate((node) => node.style.removeProperty("inline-size"));
  await list.nth(2).check();
  await list.nth(2).press("ArrowDown");
  assert.ok(await list.last().isChecked());
}

async function read(page) {
  const book = page.getByRole("region", {
    name: "Breakout drills",
    exact: true,
  });
  const next = button(book, "Next page");
  const back = button(book, "Previous page");
  const chapter = book.getByRole("article");
  await chapter.getByText("First pass").waitFor();
  assert.equal(await back.getAttribute("aria-disabled"), "true");
  await next.press("Enter");
  await chapter.getByText("Center support").waitFor();
  await focused(page, next);
  await next.press("Space");
  await chapter.getByText("Exit together").waitFor();
  assert.equal(await next.getAttribute("aria-disabled"), "true");
  await next.press("Enter");
  assert.equal(await book.locator('[aria-current="page"]').textContent(), "3");
  await back.press("Space");
  await chapter.getByText("Center support").waitFor();
  await page.emulateMedia({ media: "print" });
  try {
    assert.equal(await book.locator("article:visible").count(), 3);
  } finally {
    await page.emulateMedia({ media: "screen" });
  }
  assert.equal(await chapter.count(), 1);
  await back.click();
  await chapter.getByText("First pass").waitFor();
}

export async function check({ page }) {
  await venues(page);
  await read(page);
  await checkLayout(page);
}
