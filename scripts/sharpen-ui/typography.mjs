import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

async function checkNotice(page) {
  const notice = page.locator('fieldset[aria-labelledby="team-bulletin"]');
  const search = notice.getByRole("searchbox", { name: "Find in notice" });
  const heading = notice.getByRole("heading", {
    level: 3,
    name: "Saturday skate",
  });
  await heading.waitFor();
  assert.equal(await notice.getByText("Draft", { exact: true }).count(), 1);
  assert.equal(await notice.locator("p strong").textContent(), "6 p.m.");
  assert.equal(await notice.locator("p em").textContent(), "both");
  assert.equal(
    await notice.locator("blockquote + figcaption cite").textContent(),
    "Harbor Arena access notes",
  );
  assert(
    await heading.evaluate((el) => {
      const prose = getComputedStyle(el.parentElement);
      return (
        Number.parseFloat(getComputedStyle(el).fontSize) >
          Number.parseFloat(prose.fontSize) && prose.maxWidth !== "none"
      );
    }),
    "The deployed Guide must include the package type scale and reading measure",
  );

  const marks = notice.locator("mark");
  assert.deepEqual(await marks.allTextContents(), ["gate", "Gate"]);
  // Literal punctuation, competing prefixes and empty searches must leave
  // the notice intact, including the words nested in semantic elements.
  for (const [query, expected] of [
    ["g ga Gate p.m.", ["gate", "p.m.", "g", "Gate"]],
    ["<em> .* []", []],
    ["ARENA BoTH", ["both", "Arena"]],
    ["  ", []],
  ]) {
    await search.fill(query);
    assert.deepEqual(await marks.allTextContents(), expected);
    assert.equal(
      await notice.locator("p").textContent(),
      "Meet at gate 3 by 6 p.m. Bring both jerseys.",
    );
  }
  await focused(page, search);
  await search.fill("Gate");
}

async function checkArchive(page, width, tab) {
  const archive = page.locator('fieldset[aria-labelledby="film-archive"]');
  const choose = archive.getByRole("combobox", { name: "Clip" });
  const views = archive.locator("output data");
  assert.equal(await views.getAttribute("value"), "124");
  assert.equal(await views.textContent(), "124 views");

  const title = button(archive, "Clip title");
  const path = button(archive, "File path");
  const value = archive.locator(".ui-truncate-value").last();
  await title.press("Space");
  await focused(page, title);
  assert.equal(await title.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await focused(page, title);
  assert.equal(await title.getAttribute("aria-expanded"), "false");
  await page.keyboard.press(tab);
  await focused(page, path);
  assert.equal(
    await path.getAttribute("aria-controls"),
    await value.getAttribute("id"),
  );

  // The extension includes a decomposed accent. A sliced code unit would
  // leave the accent on the ellipsis. A split flex row can add a newline.
  const suffix = archive.locator("[data-suffix]");
  assert.equal(await suffix.getAttribute("data-suffix"), "e\u0301.mp4");
  assert(
    await suffix.evaluate(
      (el) => el.clientWidth > 0 && el.ariaHidden === "true",
    ),
  );
  assert(
    await value.evaluate((el) => {
      const selection = window.getSelection();
      selection.selectAllChildren(el);
      const intact = selection.toString() === el.textContent;
      selection.removeAllRanges();
      return (
        intact &&
        el.scrollWidth > el.clientWidth &&
        getComputedStyle(el).textOverflow === "ellipsis"
      );
    }),
    "The file path must copy without an added line break",
  );
  await path.press("Enter");
  assert.equal(await path.getAttribute("aria-expanded"), "true");
  assert.equal(await suffix.count(), 0);
  assert(
    await value.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth && el.getClientRects().length > 0,
    ),
  );
  await checkLayout(page);
  await path.click();
  assert.equal(await path.getAttribute("aria-expanded"), "false");

  if (width === 390) {
    // The current title fits a tablet. Its focused disclosure disappears
    // when the viewport grows, so focus should stay on that same text.
    const initial = page.viewportSize();
    await choose.selectOption("semifinal");
    await title.press("Enter");
    await page.setViewportSize({ width: 820, height: 1180 });
    await title.waitFor({ state: "detached" });
    await focused(page, archive.getByText("A quick pass", { exact: false }));
    await page.setViewportSize(initial);
    await title.waitFor();
    assert.equal(await title.getAttribute("aria-expanded"), "false");
  }
  await choose.selectOption("practice");
  assert.equal(await archive.getByRole("button").count(), 0);
  assert.equal(await views.getAttribute("value"), "1");
  assert.equal(await views.textContent(), "1 view");
  await choose.selectOption("final");
  await path.waitFor();
}

async function checkExport(page) {
  const file = page.locator('fieldset[aria-labelledby="copy-roster"]');
  const token = file.locator("figcaption code");
  const code = file.locator("pre > code");
  const select = button(file, "Select code");
  const selected = () => page.evaluate(() => window.getSelection().toString());
  await token.click();
  assert.equal(await selected(), "line-one.csv");
  await select.press("Enter");
  await focused(page, select);
  const csv = await code.textContent();
  assert.equal(await selected(), csv);
  assert.equal(csv.split("\n").length, 4);
  const copy = button(file, "Copy CSV");
  await copy.press("Enter");
  await page.waitForFunction((value) => window.lastCopy === value, csv);
  await focused(page, copy);
  assert(
    await code.evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        style.whiteSpace === "pre-wrap" &&
        (style.userSelect || style.webkitUserSelect) === "all"
      );
    }),
  );
}

export async function check({ page, width, tab }) {
  await checkNotice(page);
  await checkArchive(page, width, tab);
  await checkExport(page);
}
