import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  guildId,
  homePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
  teams,
} from "./fixture.mjs";

export default async function ({ browser, origin, output }) {
  for (const width of [320, 390, 820, 1440]) {
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width, height: width === 320 ? 568 : 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await fixtureMedia(page);
    const numeral = width === 320 ? "0" : "00";
    const team = {
      ...teams[0],
      logo: "/team-logos/blue.png",
      numeral,
      role: null,
    };
    const app = {
      id: "player",
      name: "Stride",
      route: "/apps/player",
      servers: [
        {
          guildId,
          name: "Ice Owls",
          context: team.name,
          identity: { name: "Kim Lee", number: numeral },
        },
      ],
    };
    await mockPlayer(page, origin, {
      meFields: { teams: [team], numeral, gameDay: false },
      apps: [app],
    });
    const home = homePayload("day", PINNED_NOW);
    home.hero.game.startsAt = PINNED_NOW + 38 * 60;
    home.hero.game.endsAt = home.hero.game.startsAt + 3600;
    home.hero.game.place = "Iceplex Rink 2 · Locker room 3";
    await page.route(`${origin}/api/player?*`, (route) =>
      route.fulfill({ json: { ...home, csrf: "csrf", guildId } }),
    );
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const dock = page.locator(".app-nav");
    const header = page.locator(".app-header");
    const ice = page.locator(".player-ice");
    await ice
      .getByRole("button", { name: "Running late", exact: true })
      .waitFor();
    await header.locator(".app-identity .jersey-disc").waitFor();
    await settle(page);
    assert.equal(
      await header.locator(".app-identity .jersey-disc").textContent(),
      numeral,
    );
    assert.equal(await ice.locator(".jersey-disc").textContent(), numeral);
    assert.equal(await header.getByRole("link", { name: "Rally" }).count(), 0);
    assert.deepEqual(await dock.getByRole("link").allTextContents(), [
      "Home",
      "Schedule",
      "Games",
      "Sharpening",
      "Profile",
    ]);
    const screen = await page.locator(".game-hero").boundingBox();
    assert.equal(screen.x, 0);
    assert.equal(screen.width, width);
    assert.equal(await page.locator(".sport-dial [data-lit]").count(), 38);
    assert.equal(await page.locator(".player-until").count(), 0);
    assert.equal(
      (await page.locator(".game-hero").textContent()).match(/Locker room 3/g)
        ?.length,
      1,
    );
    assert.equal(
      await ice
        .locator(".line-diagram [data-active]")
        .getAttribute("data-place"),
      "LW",
    );
    const bottom =
      width >= 1024 ? page.viewportSize().height : (await dock.boundingBox()).y;
    for (const controls of [
      ice.locator(".answer-control"),
      ...(width >= 390 ? [page.locator(".player-ask .player-pair")] : []),
    ]) {
      const bounds = await controls.boundingBox();
      assert.ok(
        bounds.y + bounds.height <= bottom,
        `Visible decisions at ${width}`,
      );
    }
    const launch = header.getByRole("link", { name: "My apps" });
    const rules = header.getByRole("link", { name: "Rules" });
    for (const trigger of [
      launch,
      rules,
      header.getByRole("link", { name: "Account" }),
    ]) {
      const box = await trigger.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44);
    }
    await page.clock.fastForward(60_000);
    await page.getByText("In 37 min", { exact: true }).waitFor();
    assert.equal(await page.locator(".sport-dial [data-lit]").count(), 37);
    await page.screenshot({ path: `${output}/player-dock-${width}.png` });
    if (width === 390) {
      const late = ice.getByRole("button", { name: "Running late" });
      await late.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(() =>
        document.activeElement?.classList.contains("player-late"),
      );
      await launch.focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(
        (u) =>
          u.pathname === "/apps" &&
          u.searchParams.get("from") === "app" &&
          u.searchParams.get("guild") === guildId,
      );
      await page.getByRole("heading", { level: 1, name: "My apps" }).waitFor();
      await page.getByRole("link", { name: /Stride/ }).click();
      await page.waitForURL(playerUrl(origin));
      await ice.waitFor();
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
}
