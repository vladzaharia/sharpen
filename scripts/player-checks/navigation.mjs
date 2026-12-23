import assert from "node:assert/strict";
import {
  accountPanel,
  accountTrigger,
  appSwitch,
  closeAccount,
  openAccount,
  pickTeam,
  teamChoice,
} from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import {
  guildId,
  homePayload,
  meFields,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  setTextScale,
  settle,
  teams,
  whileTabLoads,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const places = (page) => page.getByRole("navigation", { name: "Places" });

/** The number on the plate of the account button is part of its name. */
const accountName = (page) => accountTrigger(page).getAttribute("aria-label");

async function switchClub(browser, origin, output) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const other = "100000000000000016";
  const servers = [
    { guildId, name: "Ice Owls", identity: { name: "Kim Lee", number: "19" } },
    {
      guildId: other,
      name: "Northshore",
      identity: { name: "Kim Moreno", number: "00" },
    },
  ];
  await mockPlayer(page, origin, {
    apps: [{ id: "player", name: "Stride", route: "/apps/player", servers }],
  });
  const reads = [];
  const access = Promise.withResolvers();
  const identity = Promise.withResolvers();
  await page.route(`${origin}/api/**`, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const guild = searchParams.get("guild");
    if (guild === guildId && pathname === "/api/profile") await access.promise;
    if (guild === guildId && pathname === "/api/player/me")
      await identity.promise;
    if (pathname === "/api/profile-servers")
      return route.fulfill({
        json: {
          servers: servers.map(({ guildId, name }) => ({ id: guildId, name })),
        },
      });
    if (pathname.startsWith("/api/player")) reads.push([guild, pathname]);
    if (pathname === "/api/player/games/g1" && guild === guildId)
      return route.fulfill({
        json: { ...payload("day", PINNED_NOW), csrf: "first", guildId },
      });
    if (guild !== other) return route.fallback();
    const base = { csrf: "new", guildId: other };
    if (pathname === "/api/profile")
      return route.fulfill({
        json: {
          ...base,
          operator: false,
          settings: false,
          enabledModules: ["team"],
          server: { id: other, name: "Northshore" },
          profile: { name: "Kim Moreno", display_name: "Kim Moreno" },
          teams: [],
          events: [],
          hollows: [],
        },
      });
    const team = {
      id: "t52",
      name: "Surge",
      numeral: "00",
      role: null,
      logo: null,
    };
    if (pathname === "/api/player/me")
      return route.fulfill({
        json: {
          ...base,
          ...meFields(PINNED_NOW, {
            teams: [team],
            name: "Kim Moreno",
            numeral: "00",
            gameDay: false,
          }),
        },
      });
    if (pathname === "/api/player") {
      const home = homePayload("week", PINNED_NOW);
      home.hero.game = {
        ...home.hero.game,
        teamId: team.id,
        teamName: team.name,
        id: "new-game",
        opponent: "Rapids",
      };
      return route.fulfill({
        json: {
          ...base,
          ...home,
          stream: [],
          sharpening: [],
          lastGame: null,
          teams: [team],
        },
      });
    }
    return route.fulfill({ status: 404, json: { error: "No game here." } });
  });
  await page.goto(`${playerUrl(origin, "/games/g1")}&team=t1&game=g1`, {
    waitUntil: "domcontentloaded",
  });
  const app = page.getByRole("main");
  await app.getByRole("status").filter({ hasText: "Loading" }).waitFor();
  assert.equal(await app.locator("a[href], button").count(), 0);
  const header = page.getByRole("banner");
  // Before access is read the first frame stands where the header will.
  const height = (
    await page.locator(".first-frame .shell-header").boundingBox()
  ).height;
  access.resolve();

  // With the matchup known but the registration outstanding, expose no
  // provisional controls in the space for a player's spot or club picker.
  await page.locator(".pgame .game-hero").waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator(".pgame .player-place").count(), 0);
  const positions = () =>
    Promise.all(
      [appSwitch(page), accountTrigger(page)].map((control) =>
        control.boundingBox(),
      ),
    );
  const before = await positions();
  identity.resolve();
  const trigger = accountTrigger(page);
  await header.getByRole("link", { name: "Rally" }).waitFor();
  await page.locator(".pgame .player-place").waitFor();
  await settle(page);
  assert.equal((await header.boundingBox()).height, height);
  assert.deepEqual(
    await positions(),
    before,
    "The shortcuts keep their positions",
  );
  // A phone shows the app by its mark, which names it, and the club in words.
  assert.ok(await appSwitch(page).locator("img").isVisible());
  const club = header.getByText("Blue Team", { exact: true });
  await club.waitFor();
  assert.ok(
    await club.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "The club name fits at 390px beside the two shortcuts",
  );
  const controls = await header
    .locator("button, a")
    .evaluateAll((nodes) =>
      nodes
        .map((node) => node.getBoundingClientRect().toJSON())
        .filter((box) => box.width),
    );
  assert.ok(controls.every((box) => box.width >= 44 && box.height >= 44));
  await page.screenshot({ path: `${output}/player-header-390.png` });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "My account" });
  const server = panel.getByRole("button", { name: "Switch club, Ice Owls" });
  await panel.locator(":focus").waitFor();
  await server.press("Enter");
  const picker = page.getByRole("region", { name: "Switch club" });
  await picker.waitFor();
  await picker
    .getByRole("button", { name: /Ice Owls.*Kim Lee.*#19/, pressed: true })
    .waitFor();
  await picker
    .getByRole("button", {
      name: /Northshore.*Kim Moreno.*#00/,
      pressed: false,
    })
    .waitFor();
  await settle(page);
  await page.screenshot({ path: `${output}/player-switch-server-390.png` });
  const northshore = picker.getByRole("button", { name: /Northshore/ });
  await picker.getByRole("button", { name: /Ice Owls/ }).focus();
  await page.keyboard.press("Tab");
  assert.ok(
    await northshore.evaluate((node) => node === document.activeElement),
  );
  reads.length = 0;
  await page.keyboard.press("Enter");
  await page.waitForURL(`${origin}/apps/player?guild=${other}`);
  await page
    .getByRole("heading", { level: 2, name: "Surge vs Rapids" })
    .waitFor();
  await page.locator(".player-place").getByText("Kim Moreno").waitFor();
  assert.match(await accountName(page), / 00$/);
  await header.getByText("Surge", { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("sharpen-server")),
    other,
  );
  assert.equal(await app.getByText("Kim Lee", { exact: true }).count(), 0);
  assert.ok(
    reads.length >= 2 &&
      reads.every(
        ([guild, path]) =>
          guild === other && ["/api/player", "/api/player/me"].includes(path),
      ),
    JSON.stringify(reads),
  );
  // This club has no sharpening, so it is no place either.
  await places(page).getByRole("button", { name: "Everything" }).click();
  await page.getByRole("link", { name: "All games" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "My skates" }).count(), 0);
  await context.close();
}

async function teamShortcuts(browser, origin, output) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const roster = teams.map((team, i) => ({
    ...team,
    numeral: i ? "00" : "0",
    logo: null,
    role: null,
    hone: "plus",
    coachingView: { position: i ? "goalie" : "skater", revision: 1 },
  }));
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    empty: true,
    homeTeams: roster,
    meFields: { teams: roster, nextGame: null, gameDay: false },
  });
  const reads = [];
  const film = `${origin}/api/player/hone?*`;
  await page.route(film, (route) => {
    const team = new URL(route.request().url()).searchParams.get("team");
    reads.push(team);
    return route.fulfill({ json: { guildId, team, hone: true, plus: true } });
  });
  await page.goto(playerUrl(origin));
  // Across all teams there is no one number to wear.
  assert.doesNotMatch(await accountName(page), /\d/);
  const panel = await openAccount(page);
  const goalies = panel.getByRole("group", { name: "Hone+ for Goalies" });
  await goalies
    .getByRole("switch", { name: /Blue Team/, checked: false })
    .waitFor();
  await goalies
    .getByRole("switch", { name: /Purple Team/, checked: true })
    .waitFor();
  // Text can grow while the sheet is already open at the same phone width.
  for (const percent of [200, 100]) {
    await setTextScale(page, percent);
    await settle(page);
    assert.ok(
      await panel.evaluate((el) =>
        [...el.querySelectorAll("button, a, label")].every((node) => {
          const { left, right } = node.getBoundingClientRect();
          return left >= -1 && right <= innerWidth + 1;
        }),
      ),
      `Every control of the account stays on the phone at ${percent}%`,
    );
  }
  assert.deepEqual(reads, []);
  await panel.getByRole("button", { name: "Switch team, All teams" }).click();
  await Promise.all([
    page.waitForResponse(film),
    teamChoice(page, "Purple Team").click(),
  ]);
  await closeAccount(page);
  await accountTrigger(page).and(page.locator('[aria-label$=" 00"]')).waitFor();
  await page.reload();
  await page.getByRole("banner").getByText("Purple Team").waitFor();
  await openAccount(page);
  assert.deepEqual([...new Set(reads)], ["t2"]);
  await panel
    .getByRole("switch", { name: /^Hone\+ for Goalies/, checked: true })
    .waitFor();
  assert.equal(
    await panel.getByRole("switch", { name: /Blue Team/ }).count(),
    0,
  );
  await panel.getByRole("link", { name: "Settings", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
  await openAccount(page);
  const theme = panel.getByRole("button", { name: "Theme", exact: true });
  await theme.click();
  const picker = panel.getByRole("radiogroup", { name: "Theme" });
  await picker.waitFor();
  await page.goBack();
  await picker.waitFor({ state: "hidden" });
  await theme.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await pickTeam(page, "All teams", "Purple Team");
  await openAccount(page);
  await goalies.waitFor();
  await page.screenshot({ path: `${output}/player-account-teams.png` });
  // Closing a pending offer must not share availability after reconnecting.
  await page.context().setOffline(true);
  await panel.getByRole("switch", { name: "Available to sub" }).press("Space");
  await panel.getByText("Turns on when connected").waitFor();
  // The account page is on another host, which keeps nothing here.
  const before = page.url();
  await panel.getByRole("link", { name: "Account", exact: true }).click();
  await page.getByText("Account needs a signal").waitFor();
  assert.equal(page.url(), before);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.context().setOffline(false);
  await openAccount(page);
  await panel
    .getByRole("switch", { name: "Available to sub", checked: false })
    .waitFor();
  assert.deepEqual(state.actions, []);
  await page.context().close();
}

/** From 1100 px the account is a card in the upper right corner, over the dimmed page. */
async function accountCard(browser, origin) {
  const viewport = { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  await mockPlayer(page, origin);
  await page.goto(playerUrl(origin));
  const trigger = accountTrigger(page);
  const panel = accountPanel(page);
  const opened = async () => {
    await panel.waitFor();
    await panel.locator(":focus").waitFor();
    await settle(page);
    return panel.boundingBox();
  };
  const closed = async () => {
    await panel.waitFor({ state: "hidden" });
    await trigger.and(page.locator(":focus")).waitFor();
  };
  const ways = {
    "a press beside it": () => page.mouse.click(200, 450),
    Escape: () => page.keyboard.press("Escape"),
    Back: () => page.goBack(),
  };
  for (const [way, close] of Object.entries(ways)) {
    await trigger.click();
    const card = await opened();
    assert.equal(card.y, 0, way);
    assert.equal(Math.round(card.x + card.width), viewport.width, way);
    assert.ok(card.height < viewport.height, `As tall as its content: ${way}`);
    await close();
    await closed();
  }
  // Taller than the screen, it stops there and the content scrolls inside it.
  const height = 240;
  await page.setViewportSize({ width: viewport.width, height });
  await trigger.click();
  const card = await opened();
  assert.equal(card.height, height);
  assert.ok(
    await panel
      .locator(".layer-body")
      .evaluate((body) => body.scrollHeight > body.clientHeight),
    "The content is taller than this screen",
  );
  const last = panel.getByRole("link", { name: "Account", exact: true });
  await last.focus();
  const door = await last.boundingBox();
  assert.ok(door.y >= 0 && door.y + door.height <= height);
  await context.close();
}

async function pendingTabs(browser, origin) {
  for (const [from, query, next, loaded] of [
    [
      "/games",
      "&segment=results&season=retired",
      "Calendar",
      ".player-games__team",
    ],
    // Request public listings explicitly. An implicit opening mode waits for
    // the personal schedule before deciding whether the week is empty.
    ["/schedule", "&mode=all", /^Next/, '.calendar-events[aria-busy="false"]'],
  ]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    await fixtureMedia(page);
    await mockPlayer(page, origin);
    const ice = Promise.withResolvers();
    if (from === "/schedule")
      await page.route(`${origin}/api/player/ice?*`, async (route) => {
        await ice.promise;
        return route.fallback();
      });
    const read = Promise.withResolvers();
    const pattern = `${origin}/api/player${from}?*`;
    await page.route(pattern, async (route) => {
      await read.promise;
      return route.fallback();
    });
    await Promise.all([
      page.waitForRequest(pattern),
      page.goto(playerUrl(origin, from) + query),
    ]);
    if (from === "/schedule") {
      // A first rink listing must not hide the app and drop keyboard focus.
      const current = places(page).locator("[aria-current=page]");
      await current.focus();
      ice.resolve();
      await page.locator('[data-calendar-key^="ice-"]').first().waitFor();
      assert.ok(
        await current.evaluate((node) => document.activeElement === node),
        "Rink times arriving took focus from the Calendar tab",
      );
    }
    await whileTabLoads(page, next, async () => {
      read.resolve();
      await page.locator(loaded).first().waitFor();
    });
    await page.context().close();
  }
}

export default async function ({ browser, origin, output }) {
  await teamShortcuts(browser, origin, output);
  await pendingTabs(browser, origin);
  await switchClub(browser, origin, output);
  await accountCard(browser, origin);
  for (const width of [320, 390, 820, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 320 ? 568 : 844 },
      // The tablet shows the extra local time for a travelling player.
      timezoneId: width === 820 ? "UTC" : "America/Los_Angeles",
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
    home.hero.lineup.goalie = null;
    await page.route(`${origin}/api/player?*`, (route) =>
      route.fulfill({ json: { ...home, csrf: "csrf", guildId } }),
    );
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const dock = places(page);
    const header = page.getByRole("banner");
    // Beside the page a group may be shut. Its own name opens it.
    const reach = async (name) => {
      const link = dock.getByRole("link", { name, includeHidden: true });
      const fold = dock
        .locator("section")
        .filter({ has: page.getByRole("link", { name, includeHidden: true }) })
        .first()
        .getByRole("button", { expanded: false });
      if (await fold.count()) await fold.click();
      await link.first().waitFor();
      return link.first();
    };
    const ice = page.locator(".player-ice");
    await ice
      .getByRole("button", { name: "Running late", exact: true })
      .waitFor();
    await accountTrigger(page)
      .and(page.locator(`[aria-label$=" ${numeral}"]`))
      .waitFor();
    await settle(page);
    // A published slot puts the rink diagram in place of a second jersey.
    assert.equal(await ice.locator(".jersey-disc").count(), 0);
    assert.equal(await header.getByRole("link", { name: "Rally" }).count(), 0);
    // The bar holds four places on a phone. Wider, the pane lists every place.
    if (width < 768) {
      const words = await dock.locator("a, button").allTextContents();
      assert.equal(words.length, 4, words.join());
      assert.match(words.join(), /^Next.*,Calendar,.+,Everything$/);
    } else
      for (const name of [/^Next/, "Calendar", "All games", "All settings"])
        await reach(name);
    const screen = await page.locator(".game-hero").boundingBox();
    // The game spans all the room of the page: the whole screen, or all beside the pane.
    const room = await page.locator("main").boundingBox();
    assert.equal(screen.x, room.x);
    assert.equal(screen.width, room.width);
    assert.equal(room.x + room.width, width);
    assert.equal(
      room.x,
      width < 768 ? 0 : (await dock.boundingBox()).width,
      "Nothing but the pane stands beside the page",
    );
    assert.equal(
      await page.locator(".game-hero .sport-detail").textContent(),
      "In 38 min",
    );
    assert.equal(await page.locator(".sport-dial, [data-lit]").count(), 0);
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
    const noGoalie = ice.getByText("No goalie", { exact: true });
    assert.ok(
      await noGoalie.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getClientRects().length === 1;
      }),
      "No goalie stays together on small phones",
    );
    if (width === 820)
      await page.locator(".player-ask .calendar-visitor").first().waitFor();
    const bottom =
      width >= 768 ? page.viewportSize().height : (await dock.boundingBox()).y;
    for (const controls of [
      ice.locator(".answer-control"),
      ...(width >= 390 ? [page.locator(".player-ask .player-pair")] : []),
    ]) {
      const bounds = await controls.boundingBox();
      assert.ok(
        bounds.y + bounds.height <= bottom,
        `Visible decisions at ${width}, bottom ${bounds.y + bounds.height} above ${bottom}`,
      );
    }
    const launch = appSwitch(page);
    const everything =
      width < 768
        ? dock.getByRole("button", { name: "Everything" })
        : await reach("All settings");
    for (const trigger of [launch, everything, accountTrigger(page)]) {
      const box = await trigger.boundingBox();
      // At a desk with a pointer the pane's rows are tighter than a touch target.
      const height = trigger === everything && width >= 1100 ? 38 : 44;
      assert.ok(
        box.width >= 44 && box.height >= height,
        `Target at ${width}: ${trigger} is ${box.width}x${box.height}`,
      );
    }
    // The Home refresh reads the server clock as the page clock advances.
    home.now = PINNED_NOW + 60;
    await page.clock.fastForward(60_000);
    await page.getByText("In 37 min", { exact: true }).waitFor();
    assert.equal(
      await page.locator(".game-hero .sport-detail").textContent(),
      "In 37 min",
    );
    assert.deepEqual(await page.locator(".game-hero").boundingBox(), screen);
    await page.screenshot({ path: `${output}/player-dock-${width}.png` });
    if (width === 320) {
      for (const percent of [100, 200]) {
        await setTextScale(page, percent);
        await settle(page);
        // Larger text never clips a word of the bar or pushes a place away.
        const places = await dock.locator("a, button").evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = node.getBoundingClientRect();
            const word = node.lastElementChild.matches(".sr-only")
              ? node.lastElementChild.previousElementSibling
              : node.lastElementChild;
            return {
              word: word.textContent,
              cut: word.scrollWidth > word.clientWidth + 1,
              fits:
                box.left >= 0 &&
                box.right <= innerWidth &&
                box.bottom <= innerHeight &&
                box.width >= 44 &&
                box.height >= 44,
            };
          }),
        );
        await page.screenshot({ path: `${output}/player-bar-${percent}.png` });
        assert.deepEqual(
          places.filter(({ cut, fits }) => cut || !fits),
          [],
          `Places at ${percent}%`,
        );
      }
      await setTextScale(page, null);
      home.hero.lineup = null;
      await page.reload({ waitUntil: "domcontentloaded" });
      assert.equal(await ice.locator(".jersey-disc").textContent(), numeral);
      // A failed identity read still leaves the game's own actions usable.
      // Mounting the lineup must not prompt another profile read.
      let requests = 0;
      await page.route(`${origin}/api/player/me?*`, (route) => {
        requests++;
        return route.fulfill({
          status: 503,
          json: { error: "Profile unavailable." },
        });
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await ice.getByRole("button", { name: "Running late" }).waitFor();
      await settle(page);
      assert.equal(requests, 1);
      assert.equal(await ice.locator(".jersey-disc").count(), 0);
      await header
        .getByRole("button", { name: "My account", exact: true })
        .waitFor();
    }
    if (width === 390) {
      const skip = page.getByRole("button", {
        name: /^Skip to (next|page)$/,
      });
      await skip.focus();
      await page.keyboard.press("Enter");
      await page.locator("main h1:focus").waitFor();
      await page.keyboard.press("Tab");
      assert.ok(
        await page.locator("main :focus-visible").count(),
        "Tab after Skip reaches the page, past both bars",
      );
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
      const chooser = page.getByRole("dialog", { name: "Switch apps" });
      await chooser.getByRole("link", { name: "My apps", exact: true }).click();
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
