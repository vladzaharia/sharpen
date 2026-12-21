import assert from "node:assert/strict";
import {
  guildId,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).first().click();
async function capture(page, output, name, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".rg img")].every(
      (img) => img.complete && img.naturalWidth,
    ),
  );
  await settle(page);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    `${name} fits ${width}`,
  );
  await page.screenshot({
    path: `${output}/rink-${name}-${width}.png`,
    fullPage: true,
  });
}

async function publicPages({ browser, origin, output }) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 950 },
  });
  try {
    const privateReads = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/")) privateReads.push(path);
    });
    await page.goto(`${origin}/rinks`);
    const links = page.locator(".rg-directory-list a");
    await links.first().waitFor();
    assert.equal(await links.count(), 10);
    await capture(page, output, "directory", 1366);
    const urls = await links.evaluateAll((els) => els.map((a) => a.href));
    const search = page.getByRole("searchbox");
    await search.fill("KCI");
    assert.equal(await links.count(), 1);
    assert.equal(
      new URL(await links.first().evaluate((a) => a.href)).pathname,
      "/rinks/iceplex",
    );
    await search.clear();
    await page.setViewportSize({ width: 768, height: 900 });
    await page.getByRole("radio", { name: "Map", exact: true }).check();
    await capture(page, output, "region", 768);
    const region = page.locator(".rg-city-map");
    for (const [slug, label] of [
      ["angel", "Angel of the Winds"],
      ["everett", "Everett Community"],
      ["iceplex", "Kraken Iceplex"],
    ]) {
      const pin = region.getByText(label, { exact: true });
      const details = await pin.evaluate((a) => {
        const text = document.createRange();
        text.selectNodeContents(a);
        return {
          path: new URL(a.href).pathname,
          lines: text.getClientRects().length,
        };
      });
      assert.deepEqual(details, { path: `/rinks/${slug}`, lines: 1 }, label);
    }
    for (const href of urls) {
      await page.goto(href);
      const slug = new URL(href).pathname.split("/").at(-1);
      const map = page.locator(".rg-map");
      await map.getByRole("button").first().waitFor();
      assert.equal(await page.locator(".rg-game").count(), 0);
      if (slug === "iceplex") {
        await map.locator('[data-place="l7"]').click();
        await page.locator(".rg-route").getByText("Locker room 7").waitFor();
        for (const width of [1366, 820, 390])
          await capture(page, output, "iceplex", width);
        await click(page, "Zoom in");
        assert.ok(
          await map.evaluate(
            (e) => e.clientWidth > e.parentElement.clientWidth,
          ),
        );
        await click(page, "Fit map");
        await page.getByRole("radio", { name: "Level 2" }).check();
        await map.locator('[data-place="coffee"]').click();
        await page
          .getByText(/across from the Team Store/i)
          .first()
          .waitFor();
        await click(page, "Find a place");
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("searchbox").fill("LR17");
        await dialog.getByRole("button", { name: /Guest Services/ }).click();
        await map.locator('[data-place="desk"][aria-pressed="true"]').waitFor();
        assert.equal(new URL(page.url()).search, "");
        await page.goto(`${href}?sheet=2`);
        await map
          .locator('[data-place="r2"][data-sheet][aria-pressed="true"]')
          .waitFor();
        await click(page, "Find a place");
        await dialog.getByRole("searchbox").fill("transit");
        assert.equal(await dialog.locator(".rg-list button").count(), 2);
        await dialog.getByRole("button", { name: /Northgate Station/ }).click();
        await map.locator('[data-place="@rail"][aria-pressed=true]').waitFor();
        await page.reload();
        await map.locator('[data-place="@rail"][aria-pressed=true]').waitFor();
        await click(page, "Map");
        await map.locator('[data-place="r2"][data-sheet]').waitFor();
        await page
          .locator(".rg-route")
          .getByText(/West boardwalk/)
          .first()
          .waitFor();
      } else if (slug === "renton") {
        await page.goto(`${href}?sheet=3`);
        await map.locator('[data-place="desk"][aria-pressed="true"]').waitFor();
        assert.equal(await map.locator("[data-sheet]").count(), 0);
        await page
          .locator(".rg-route")
          .getByText(/Check the screens/i)
          .waitFor();
      } else {
        await page.getByRole("radio", { name: "Aerial", exact: true }).check();
        await page.locator(".rg-aerial").waitFor();
        await page.getByRole("radio", { name: "Inside", exact: true }).check();
      }
      if (slug === "snoqualmie" || slug === "kirkland") {
        const expected = slug === "snoqualmie" ? 12 : 4;
        assert.equal(await map.locator('[data-kind="room"]').count(), expected);
      } else if (slug !== "iceplex") {
        assert.equal(await map.locator('[data-kind="room"]').count(), 0);
      }
      await click(page, "Getting here");
      await page.getByRole("radio", { name: "Transit" }).check();
      await page.locator(".rg-route dt").first().waitFor();
      await click(page, "Directions");
      const directions = page.getByRole("link", { name: "Google Maps" });
      const hrefOut = new URL(await directions.getAttribute("href"));
      assert.equal(hrefOut.searchParams.get("travelmode"), "transit");
      if (slug === "angel" || slug === "everett")
        assert.match(
          hrefOut.searchParams.get("destination"),
          slug === "angel" ? /Oakes/ : /Broadway/,
        );
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await click(page, "Hockey");
      await page.locator(".rg-details-stack").first().waitFor();
      if (slug === "iceplex") {
        await page.getByRole("radio", { name: "Stick & Puck" }).check();
        const item = page.getByRole("checkbox").first();
        await item.check();
        await click(page, "Services");
        await page.goBack();
        await page
          .getByRole("radio", { name: "Stick & Puck", checked: true })
          .waitFor();
        assert.ok(await item.isChecked());
        await page.reload();
        await page
          .getByRole("radio", { name: "Stick & Puck", checked: true })
          .waitFor();
        assert.ok(!(await item.isChecked()));
      }
      await click(page, "Services");
      await page.getByText("Accessibility", { exact: true }).waitFor();
    }
    assert.deepEqual(privateReads, []);
  } finally {
    await page.context().close();
  }
}

async function gamePage({ browser, origin, output }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    await mockPlayer(page, origin);
    const game = payload("upcoming", PINNED_NOW);
    const rink = "KCI Smrt";
    let room = {
      label: null,
      source: null,
      reportedBy: null,
      reportedAt: null,
      canReport: true,
      revision: "v1",
    };
    const posted = [];
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({
        json: {
          ...game,
          csrf: "csrf",
          guildId,
          rink,
          lockerRoom: room.label,
          room,
          game: { ...game.game, rink, room, place: rink },
        },
      }),
    );
    await page.route(`${origin}/api/player/action**`, (route) => {
      const request = route.request().postDataJSON();
      posted.push(request);
      if (request.revision === "v1") {
        room = {
          label: "8",
          source: "team",
          reportedBy: "Kim Lee",
          reportedAt: PINNED_NOW,
          canReport: true,
          revision: "v2",
        };
        return route.fulfill({ json: { room } });
      }
      room = {
        ...room,
        label: "LR11",
        source: "official",
        reportedBy: null,
        canReport: false,
        revision: "v3",
      };
      return route.fulfill({
        status: 400,
        json: { error: "The rink posted a room." },
      });
    });
    await page.goto(playerUrl(origin, "/games/g1"));
    await page
      .getByText(/Check the screens/)
      .first()
      .waitFor();
    const preview = page.locator(".rg-game-venue .rg-preview-plan");
    await preview.locator('[data-place="r2"][data-sheet]').waitFor();
    assert.ok((await preview.boundingBox()).width >= 120);
    await page.getByRole("link", { name: "Rink guide", exact: true }).click();
    await page
      .locator('.rg-map-pin[data-place="roomArea"][aria-pressed="true"]')
      .first()
      .waitFor();
    assert.equal(new URL(page.url()).pathname, "/apps/player/games/g1");
    assert.equal(new URL(page.url()).searchParams.get("tab"), "rink");
    await capture(page, output, "pending", 390);
    const submit = async (label, value) => {
      await click(page, label);
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Room number or name").fill(value);
      await dialog.getByText(/Blue Team will see/).waitFor();
      await dialog.getByRole("button", { name: label, exact: true }).click();
    };
    // Even if we were looking at another door, a new report takes us to ours.
    await page.locator('[data-place="l6"]').click();
    await page.locator('[data-place="l6"][aria-pressed=true]').waitFor();
    await submit("Share room", "8");
    await page.getByText("Shared by Kim Lee").waitFor();
    await page.locator('[data-place="l8"][aria-pressed="true"]').waitFor();
    await page.locator('[data-place="r2"][data-sheet]').waitFor();
    await capture(page, output, "reported", 820);
    await page.getByRole("radio", { name: "Level 2" }).check();
    await submit("Update room", "10");
    await page.locator(".rg-game").getByText("Posted by the rink").waitFor();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/Locker room 11/).waitFor();
    assert.ok(
      await dialog.getByRole("button", { name: "Update room" }).isDisabled(),
    );
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(
      await page.getByRole("button", { name: "Update room" }).count(),
      0,
    );
    await page.locator('[data-place="l11"][aria-pressed="true"]').waitFor();
    assert.deepEqual(
      posted.map((p) => [p.action, p.gameId, p.revision, p.room]),
      [
        ["report-room", "g1", "v1", "8"],
        ["report-room", "g1", "v2", "10"],
      ],
    );
    assert.ok(posted.every((p) => p.requestId));
    await capture(page, output, "official", 1366);
    await click(page, "Getting here");
    await page.getByRole("radio", { name: "Transit" }).check();
    await page.locator('[data-place="@rail"][aria-pressed=true]').waitFor();
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("section"), "arrival");
    assert.equal(url.searchParams.get("topic"), "transit.rail");
    assert.equal(url.searchParams.get("guild"), guildId);
    assert.doesNotMatch(url.search, /LR11|Kim|room|revision/i);
    await page.goBack();
    await page.getByRole("radio", { name: "Drive", checked: true }).waitFor();
    await page.goBack();
    await page.locator('[data-place="l11"][aria-pressed="true"]').waitFor();
    await click(page, "All Seattle rinks");
    const browse = page.locator(".rg-browser");
    await browse
      .locator(".rg-directory-list")
      .getByRole("button", { name: /Sno-King Renton/ })
      .click();
    await browse.locator(".rg-map").waitFor();
    const selected = new URL(page.url());
    assert.equal(selected.pathname, "/apps/player/games/g1");
    assert.equal(selected.searchParams.get("venue"), "renton");
    assert.doesNotMatch(selected.search, /LR11|Kim|room|revision/i);
    assert.equal(await browse.locator(".rg-game").count(), 0);
    await page.keyboard.press("Escape");
    await browse.waitFor({ state: "hidden" });
    await page.locator('[data-place="l11"][aria-pressed="true"]').waitFor();
  } finally {
    await context.close();
  }
}

async function guestPage({ browser, origin, output }) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  try {
    await mockPlayer(page, origin);
    const game = payload("guest", PINNED_NOW);
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({ json: { ...game, csrf: "csrf", guildId } }),
    );
    await page.goto(playerUrl(origin, "/games/g1"));
    await page.getByRole("link", { name: "Rink guide", exact: true }).click();
    await page.locator('[data-place="l3"][aria-pressed=true]').waitFor();
    await page.locator(".rg-game").getByText("Locker room 3").waitFor();
    assert.equal(
      await page.getByRole("button", { name: /^(Share|Update) room$/ }).count(),
      0,
    );
    assert.equal(await page.locator(".rg-game-status").count(), 0);
    await capture(page, output, "guest", 390);
  } finally {
    await page.context().close();
  }
}

export default async function check(harness) {
  await publicPages(harness);
  await gamePage(harness);
  await guestPage(harness);
}
