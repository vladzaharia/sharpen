import assert from "node:assert/strict";

/** Captain view, regular player report and a later official posting on the existing game poll. */
export async function run(h, size) {
  const game = h.lineupGame({
    rink: "Sno-King Snoqualmie · Rink B",
    lockerRoom: "3",
    room: {
      label: null,
      source: null,
      canReport: true,
      revision: "first",
      reportedBy: null,
      reportedAt: null,
    },
  });
  const t = await h.open(size, (s) => {
    s.games = [game];
  });
  const page = t.page;
  try {
    await page.clock.install({ time: h.now * 1000 });
    const reports = [];
    await page.route(`${h.origin}/api/player/action**`, (route) => {
      reports.push(route.request().postDataJSON());
      game.room = {
        label: "4",
        source: "team",
        canReport: true,
        revision: "second",
        reportedBy: "Kim Lee",
        reportedAt: h.now,
      };
      t.server.revision++;
      return route.fulfill({ json: { room: game.room } });
    });
    await page.goto(`${h.url(`/${game.id}`)}&tab=game`);
    await page.getByRole("link", { name: "Rink guide" }).click();
    await page.locator(".rg-map").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("tab"), "rink");
    await page.locator('.rg-map-pin[data-place="r2"][data-sheet]').waitFor();
    await page.getByRole("button", { name: "Share room" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Room number or name").fill("4");
    await dialog.getByRole("button", { name: "Share room" }).click();
    await page.locator('[data-place="l4"][aria-pressed=true]').waitFor();
    assert.equal(reports[0].gameId, game.id);
    assert.equal(reports[0].revision, "first");
    assert.equal(reports[0].action, "report-room");
    await h.noOverflow(t, "Rink guide");
    await h.shot(t, "rally-rink");
    const frame = page.locator(".rg-map-window");
    const bounds = () =>
      frame.evaluate((el) => ({
        height: el.clientHeight,
        top:
          el.getBoundingClientRect().top -
          el.closest(".rg-layout").getBoundingClientRect().top,
      }));
    const before = await bounds();
    const zoom = page.getByRole("button", { name: "Zoom in" });
    for (let step = 0; step < 3; step++) await zoom.click();
    assert.deepEqual(await bounds(), before);
    await frame.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
    game.room = {
      ...game.room,
      label: "11",
      source: "official",
      canReport: false,
      reportedBy: null,
      revision: "third",
    };
    t.server.revision++;
    await t.advance(11_000);
    await page.getByText("Posted by the rink").waitFor();
    await page.locator('[data-place="l11"][aria-pressed=true]').waitFor();
    assert.deepEqual(await bounds(), before);
    assert.ok(
      await frame.evaluate((el) => {
        const pin = el
          .querySelector("[aria-pressed=true]")
          .getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const x = pin.left + pin.width / 2;
        const y = pin.top + pin.height / 2;
        return (
          el.scrollHeight > 2 * el.clientHeight &&
          el.scrollWidth > 2 * el.clientWidth &&
          x >= box.left &&
          x <= box.right &&
          y >= box.top &&
          y <= box.bottom
        );
      }),
      "The zoomed map follows the new official room",
    );
    assert.equal(
      await page.getByRole("button", { name: "Update room" }).count(),
      0,
    );
    await page.getByRole("button", { name: "Services" }).click();
    await page.getByText("Accessibility", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("section"), "services");
    await page.goBack();
    await page.locator('[data-place="l11"][aria-pressed=true]').waitFor();
    await page.goBack();
    await page
      .locator(".rg-game-actions")
      .getByText("Posted by the rink")
      .waitFor();
    await page.getByText("Locker room 11", { exact: true }).first().waitFor();
    assert.equal(reports.length, 1);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}
