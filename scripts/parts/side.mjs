import assert from "node:assert/strict";

const NOTE = "Ten minutes late";

/** What must be the same after a turn: the words, the selection, the focus, the scroll. */
const state = (field) =>
  field.evaluate((node) => ({
    value: node.value,
    from: node.selectionStart,
    to: node.selectionEnd,
    focused: node === document.activeElement,
    top: node.closest(".layer-body, .shell-side__rest").scrollTop,
    sheet: !!node.closest("[role=dialog]"),
  }));

async function settled(page) {
  await page.waitForFunction(
    () =>
      !document.querySelector("[data-leaving]") &&
      document.getAnimations().every((a) => a.playState !== "running"),
  );
}

/** Types, selects and scrolls, then turns a tablet there and back. */
async function turn(page, field, widths, how) {
  await field.fill(NOTE);
  await field.evaluate((node) => {
    node.focus({ preventScroll: true });
    node.setSelectionRange(4, 11);
    node.closest(".layer-body, .shell-side__rest").scrollTop = 40;
  });
  // A person's scroll is told to the page long before the tablet is turned.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
  );
  const before = await state(field);
  assert(before.focused && before.top > 0, `${how}: ${JSON.stringify(before)}`);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForFunction(
      ([name, sheet]) =>
        !!document.querySelector(`[name=${name}]`)?.closest("[role=dialog]") ===
        sheet,
      [await field.getAttribute("name"), width < 1100],
    );
    await settled(page);
    assert.deepEqual(
      await state(field),
      { ...before, sheet: width < 1100 },
      `${how}, turned to ${width}`,
    );
  }
  // And the person goes on typing where they were.
  await page.keyboard.type("half an hour");
  assert.equal(await field.inputValue(), "Ten half an hour late", how);
}

const open = async (page, width, search = "") => {
  await page.setViewportSize({ width, height: 700 });
  const origin = new URL(page.url()).origin;
  await page.goto(
    `${origin}/web/parts/index.html?part=side&volume=loud${search}`,
  );
  await page.getByRole("button", { name: "Add note" }).waitFor();
};

/** What a review found, each by itself. */
export const repairs = {
  async "narrowed under a question"(page) {
    await open(page, 1180);
    await page.getByRole("button", { name: "Add note" }).click();
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    await note.fill("Words");
    await page.getByRole("button", { name: "Clear note" }).click();
    const question = page.getByRole("dialog", { name: "Clear note?" });
    await question.waitFor();
    await page.setViewportSize({ width: 820, height: 700 });
    await settled(page);
    // A press reaches it only if nothing was laid over it.
    await question.getByRole("button", { name: "Keep note" }).click();
    await page.getByRole("dialog", { name: "Add note" }).waitFor();
    assert.equal(await note.inputValue(), "Words");
  },
  async "Back while a task is busy"(page) {
    await open(page, 1180, "&was=before");
    await open(page, 1180, "&busy");
    await page.getByRole("button", { name: "Add note" }).click();
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    await note.fill("Words");
    await page.getByRole("button", { name: "Save" }).click();
    const path = page.url();
    for (const time of ["once", "twice"]) {
      await page.goBack();
      // The entry that Back used up is made again.
      await page.waitForFunction(
        () => history.state?.layers?.ids.length === 1,
        null,
        {
          timeout: 3000,
        },
      );
      assert.equal(page.url(), path, `Back left the page ${time}`);
      assert.equal(await note.inputValue(), "Words", time);
    }
  },
  async "Details opened again is not a turn"(page) {
    await open(page, 820);
    const details = page.getByRole("button", { name: "Details" });
    const reply = page.getByRole("textbox", { name: "Reply" });
    // Where an opening starts depends on the height: the title, when the first field is below.
    const focused = () =>
      page.evaluate(() =>
        document.activeElement.outerHTML.replace(/ id="[^"]*"/, ""),
      );
    await details.click();
    await settled(page);
    const start = await focused();
    await reply.fill("Words");
    await page.getByRole("button", { name: "Ask home" }).focus();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await details.click();
    await settled(page);
    assert.equal(await reply.inputValue(), "Words");
    assert.equal(
      await focused(),
      start,
      "not where it starts: the focus went back to the old place",
    );
  },
  async "a turn with a spinner in the content"(page) {
    const errors = [];
    const failed = (error) => errors.push(error.message);
    page.on("pageerror", failed);
    await open(page, 1180);
    await page.locator(".shell-side--touches [name=reply]").focus();
    await page.setViewportSize({ width: 820, height: 700 });
    await page.getByRole("dialog").waitFor();
    await settled(page);
    await page.evaluate(() => {
      const spinner = document.createElement("span");
      document.querySelector(".shell-side__own").append(spinner);
      spinner.animate(
        { opacity: [0, 1] },
        { duration: 500, iterations: 1 / 0 },
      );
    });
    // Wide, and narrow again: into a sheet, where running animations are brought to their end.
    for (const width of [1180, 820]) {
      await page.setViewportSize({ width, height: 700 });
      await page
        .locator(width < 1100 ? "[role=dialog]" : ".shell-side--touches")
        .locator("[name=reply]")
        .waitFor();
    }
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    page.off("pageerror", failed);
    assert.deepEqual(errors, []);
  },
};

/** The pane and the sheet: a turn, the keyboard and Back. */
export async function check({ page }) {
  const { width } = page.viewportSize();
  const add = page.getByRole("button", { name: "Add note" });
  const details = page.getByRole("button", { name: "Details" });
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  const task =
    width < 1100 ? page.getByRole("dialog") : page.locator(".shell-side--task");
  const gone = () => task.waitFor({ state: "detached" });
  const onAdd = () =>
    page.waitForFunction(
      () => document.activeElement?.textContent === "Add note",
      undefined,
      { timeout: 3000 },
    );

  // Escape and Back close the task and give the focus back.
  for (const close of [
    () => page.keyboard.press("Escape"),
    () => page.goBack(),
  ]) {
    await add.focus();
    await page.keyboard.press("Enter");
    await note.waitFor();
    await settled(page);
    await close();
    await gone();
    await onAdd();
  }

  // A list inside the task opens over it and leaves it open.
  await add.click();
  await settled(page);
  await page.getByRole("combobox", { name: "When" }).click();
  await page.getByRole("option", { name: "Running late" }).click();
  await settled(page);
  assert(await note.isVisible(), "choosing from a list closed the task");
  await page.keyboard.press("Escape");
  await gone();

  if (width < 1100) {
    await details.click();
    await page.getByRole("dialog", { name: "Tonight" }).waitFor();
    await settled(page);
    await page.goBack();
    await page.getByRole("dialog").waitFor({ state: "detached" });
  }

  if (width !== 820 || !page.url().includes("volume=loud")) return;
  // Each in a page of its own: a Back still on its way would cut the next load short.
  for (const repair of Object.values(repairs)) {
    const own = await page.context().newPage();
    await own.goto(page.url());
    await repair(own);
    await own.close();
  }
  for (const how of ["with moveBefore", "without moveBefore"]) {
    if (how === "without moveBefore") {
      await page.addInitScript(() => {
        delete Element.prototype.moveBefore;
      });
    }
    await page.setViewportSize({ width: 820, height: 700 });
    const at = new URL(
      "/web/parts/index.html?part=side&volume=loud",
      page.url(),
    );
    await page.goto(at.href);
    await add.waitFor();
    assert.equal(
      await page.evaluate(() => "moveBefore" in Element.prototype),
      how === "with moveBefore",
    );

    // A task: sheet, pane, sheet.
    await add.click();
    await settled(page);
    await turn(page, note, [1180, 820], `task ${how}`);
    await page.keyboard.press("Escape");
    // The typed words are asked about first.
    await page.getByRole("button", { name: "Discard" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await onAdd();

    // What the open thing touches: pane, sheet, pane.
    await page.setViewportSize({ width: 1180, height: 700 });
    const reply = page.getByRole("textbox", { name: "Reply" });
    await reply.waitFor();
    await turn(page, reply, [820, 1180], `details ${how}`);

    // Put away while narrow, the words are there when it is wide or open again.
    await page.setViewportSize({ width: 820, height: 700 });
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await details.click();
    assert.equal(await reply.inputValue(), "Ten half an hour late", how);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.setViewportSize({ width: 1180, height: 700 });
    assert.equal(await reply.inputValue(), "Ten half an hour late", how);

    // Opened in the pane, turned, Back closes it and nothing else.
    await add.click();
    await note.waitFor();
    await page.setViewportSize({ width: 820, height: 700 });
    await page.getByRole("dialog", { name: "Add note" }).waitFor();
    await settled(page);
    const path = page.url();
    await page.goBack();
    await note.waitFor({ state: "detached" });
    assert.equal(page.url(), path, `Back left the page ${how}`);
  }
}
