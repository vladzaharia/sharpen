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
  sharpeningPayload,
  teams,
  whileTabLoads,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const places = (page) => page.getByRole("navigation", { name: "Places" });

/** Safari on a Mac walks to a button only with Option held. */
const tabKey = (page) =>
  page.context().browser().browserType().name() === "webkit" &&
  process.platform === "darwin"
    ? "Alt+Tab"
    : "Tab";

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
    {
      guildId,
      name: "Owls Hockey",
      identity: { name: "Hollander", number: "24" },
    },
    {
      guildId: other,
      name: "Northshore",
      identity: { name: "Germaine", number: "00" },
    },
  ];
  await mockPlayer(page, origin, {
    apps: [
      { id: "player", name: "Stride", route: "/apps/player", servers },
      { id: "gameday", name: "Rally", route: "/apps/gameday", servers },
    ],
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
          profile: { name: "Germaine", display_name: "Germaine" },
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
            name: "Germaine",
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
  const game = app.getByRole("region", { name: "This game" });
  await game.getByRole("heading", { level: 2 }).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const answers = app.getByRole("group", { name: /^Your answer/ });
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
  await answers.waitFor();
  await settle(page);
  assert.equal((await header.boundingBox()).height, height);
  assert.deepEqual(
    await positions(),
    before,
    "The shortcuts keep their positions",
  );
  // A phone shows the app by its mark, which names it, and the club in words.
  assert.ok(await appSwitch(page).locator("img").isVisible());
  const club = header.getByText("Owls Hockey", { exact: true });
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
  const server = panel.getByRole("button", {
    name: "Switch server, Owls Hockey",
  });
  await panel.locator(":focus").waitFor();
  await server.press("Enter");
  const picker = page.getByRole("region", { name: "Switch server" });
  await picker.waitFor();
  await picker
    .getByRole("button", { name: /Owls Hockey.*Hollander.*#24/, pressed: true })
    .waitFor();
  await picker
    .getByRole("button", {
      name: /Northshore.*Germaine.*#00/,
      pressed: false,
    })
    .waitFor();
  await settle(page);
  await page.screenshot({ path: `${output}/player-switch-server-390.png` });
  const northshore = picker.getByRole("button", { name: /Northshore/ });
  await picker.getByRole("button", { name: /Owls Hockey/ }).focus();
  await page.keyboard.press(tabKey(page));
  assert.ok(
    await northshore.evaluate((node) => node === document.activeElement),
  );
  reads.length = 0;
  await page.keyboard.press("Enter");
  await page.waitForURL(`${origin}/apps/player?guild=${other}`);
  // Answered and days out, so Next has nothing to ask and lists what is coming.
  await app
    .getByRole("region", { name: "Next" })
    .getByRole("listitem")
    .filter({ hasText: /^Rapids, / })
    .waitFor();
  await accountTrigger(page)
    .and(page.locator('[aria-label*="Germaine"]'))
    .waitFor();
  assert.match(await accountName(page), / 00$/);
  await header.getByText("Surge", { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("sharpen-server")),
    other,
  );
  assert.equal(await app.getByText("Hollander", { exact: true }).count(), 0);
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
  await page.getByRole("link", { name: "Upcoming" }).waitFor();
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
  const first = page.waitForResponse(film);
  await page.goto(playerUrl(origin));
  // With no team preferred, Next offers the drill of the first one.
  await first;
  // Across all teams there is no one number to wear.
  assert.doesNotMatch(await accountName(page), /\d/);
  const panel = await openAccount(page);
  const goalies = panel.getByRole("group", { name: "Hone+ for Goalies" });
  await goalies
    .getByRole("switch", { name: /Owls Hockey/, checked: false })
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
  // Next has read that one team, once. The account sheet reads no team's film.
  assert.deepEqual(reads, ["t1"]);
  reads.length = 0;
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
    await panel.getByRole("switch", { name: /Owls Hockey/ }).count(),
    0,
  );
  await panel.getByRole("link", { name: "Settings", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  const settingsSheet = page.getByRole("dialog", { name: "Settings" });
  await settingsSheet.waitFor();
  await page.keyboard.press("Escape");
  await settingsSheet.waitFor({ state: "hidden" });
  // The account closed when Settings opened. Shut, they leave the person on its button.
  assert.equal(await panel.count(), 0);
  await accountTrigger(page).and(page.locator(":focus")).waitFor();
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

/** A shut group's row of signs has a name on each, on hover and read out. */
async function foldedGroups(browser, origin) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await fixtureMedia(page);
  await mockPlayer(page, origin);
  await page.goto(playerUrl(origin));
  const fold = places(page).locator("button[aria-expanded=false]").first();
  await fold.locator(".shell-everything__signs > span").first().waitFor();
  // Both in one look: the menu may still take in what the page has just read.
  const { names, spoken } = await fold.evaluate((group) => ({
    names: [...group.querySelectorAll(".shell-everything__signs > span")].map(
      (sign) => sign.title,
    ),
    spoken: group.querySelector("[hidden]").textContent,
  }));
  assert.ok(names.length && names.every(Boolean), `Unnamed signs: ${names}`);
  assert.ok(spoken.startsWith(names.join(", ")), `${names} / ${spoken}`);
  await page.context().close();
}

/** Every link of the account card: what is about the person opens beside the
 * page, and only their skates and their sign-in account are pages of their own. */
async function accountLinks(browser, origin) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await fixtureMedia(page);
  await mockPlayer(page, origin, {
    sharpening: sharpeningPayload(PINNED_NOW),
  });
  const opens = [
    ["My profile", "/apps/player/me", null],
    ["My skates", "/apps/player/sharpening", null],
    ["Settings", "/apps/player", "settings"],
    ["Account", "/apps", "account"],
  ];
  const card = async () => {
    await page.goto(playerUrl(origin));
    return (await openAccount(page)).getByRole("link");
  };
  assert.deepEqual(
    await (await card()).allInnerTexts(),
    opens.map(([name]) => name),
  );
  for (const [name, path, side] of opens) {
    await (await card()).filter({ hasText: name }).click();
    await page.waitForURL((url) => url.pathname === path);
    if (side) await page.getByRole("dialog", { name }).waitFor();
    // A page stands before the next goto: the address alone changes first,
    // and WebKit takes a goto made then as interrupted.
    if (name === "My skates" || name === "My profile")
      await page.getByRole("heading", { name, level: 1 }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("side"), side, name);
  }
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
      (page) => page.getByRole("list", { name: "Results" }),
    ],
    // Request public listings explicitly. An implicit opening mode waits for
    // the personal schedule before deciding whether the week is empty.
    [
      "/schedule",
      "&mode=all",
      /^Next/,
      (page) => page.locator('[data-job^="ice-"]'),
    ],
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
      await loaded(page).first().waitFor();
      assert.ok(
        await current.evaluate((node) => document.activeElement === node),
        "Rink times arriving took focus from the Calendar tab",
      );
    }
    await whileTabLoads(page, next, async () => {
      read.resolve();
      await loaded(page).first().waitFor();
    });
    await page.context().close();
  }
}

/** An address with nothing behind it names what it can and leads to Next. */
async function deadEnds(browser, origin) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await fixtureMedia(page);
  await mockPlayer(page, origin);
  await page.route(`${origin}/api/player/games?*`, (route) =>
    route.fulfill({ status: 404, json: { error: "Not found." } }),
  );
  const main = page.getByRole("main");
  const onward = main.getByRole("link", { name: "Next", exact: true });
  for (const path of ["/nowhere", "/results"]) {
    await page.goto(playerUrl(origin, path));
    await main.getByRole("heading", { name: "Page not found" }).waitFor();
    // The frame stands: the menu is there, and nothing is wider than the page.
    await page.getByRole("navigation").first().waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await onward.click();
    await page.waitForURL((url) => url.pathname === "/apps/player");
  }
  // An old or mistyped rink says so and leads to the list. It sent the page round without an end once.
  await page.goto(playerUrl(origin, "/rink-guides/nowhere"));
  await main.getByRole("heading", { name: "Rink not found" }).waitFor();
  await main.getByRole("link", { name: "All rinks", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/apps/player/rink-guides");
  await page.goto(`${playerUrl(origin, "/hone")}&team=gone`);
  await main.getByRole("heading", { name: "Pick a team" }).waitFor();
  await page.context().close();
}

export default async function ({ browser, origin, output }) {
  await deadEnds(browser, origin);
  await accountLinks(browser, origin);
  await foldedGroups(browser, origin);
  await teamShortcuts(browser, origin, output);
  await pendingTabs(browser, origin);
  await switchClub(browser, origin, output);
  await accountCard(browser, origin);
  for (const width of [320, 390, 820, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: { 320: 568, 820: 1180 }[width] ?? 844 },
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
          name: "Owls Hockey",
          context: team.name,
          identity: { name: "Hollander", number: numeral },
        },
      ],
    };
    await mockPlayer(page, origin, {
      meFields: { teams: [team], numeral, gameDay: false },
      apps: [app, { ...app, id: "gameday", route: "/apps/gameday" }],
    });
    const home = homePayload("day", PINNED_NOW);
    home.hero.game.startsAt = PINNED_NOW + 38 * 60;
    home.hero.game.endsAt = home.hero.game.startsAt + 3600;
    home.hero.game.place = "Iceplex Rink 2, Locker room 3";
    home.hero.lineup.goalie = null;
    await page.route(`${origin}/api/player?*`, (route) =>
      route.fulfill({ json: { ...home, csrf: "csrf", guildId } }),
    );
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const dock = places(page);
    const header = page.getByRole("banner");
    // Beside the page a group may be shut. Its own name opens it.
    const reach = async (name) => {
      const link = dock.getByRole("link", { name });
      const folds = dock.getByRole("button", { expanded: false });
      for (let i = 0; !(await link.first().isVisible()); i++)
        await folds.nth(i).click();
      return link.first();
    };
    const main = page.getByRole("main");
    const ice = main.getByRole("region", { name: /vs Northshore/ });
    const late = ice.getByRole("button", { name: "Running late", exact: true });
    await late.waitFor();
    await accountTrigger(page)
      .and(page.locator(`[aria-label$=" ${numeral}"]`))
      .waitFor();
    await settle(page);
    assert.equal(await header.getByRole("link", { name: "Rally" }).count(), 0);
    // The bar holds four places on a phone. Wider, the pane lists every place.
    if (width < 768) {
      assert.equal(await dock.locator("a, button").count(), 4);
      for (const [role, name] of [
        ["link", /^Next/],
        ["link", "Calendar"],
        ["link", /^(Training|Hone)/],
        ["button", "Everything"],
      ])
        await dock.getByRole(role, { name }).waitFor();
    } else
      for (const name of [/^Next/, /^Calendar/, "Upcoming"]) await reach(name);
    // The game spans all the room of the page: the whole screen, or all beside
    // the panes.
    const screen = await ice.boundingBox();
    const room = await main.boundingBox();
    assert.equal(screen.x, room.x);
    assert.equal(screen.width, room.width);
    assert.equal(
      room.x,
      width < 768 ? 0 : (await dock.boundingBox()).width,
      "Nothing but the places stands before the page",
    );
    const beside = page.getByRole("complementary", { name: "Details" });
    if (width < 1100) assert.equal(room.x + room.width, width);
    else {
      const pane = await beside.boundingBox();
      assert.ok(
        Math.abs(pane.x + pane.width - width) <= 1 &&
          pane.x <= room.x + room.width + 1,
        `The details fill what the page leaves at ${width}`,
      );
    }
    assert.equal(await ice.getByText(/in 38 min/).count(), 1);
    assert.equal((await ice.textContent()).match(/Room 3/g)?.length, 1);
    await ice.getByText("Line 2, left wing", { exact: true }).waitFor();
    if (width >= 1100)
      await beside.getByRole("img", { name: /^Left wing, .*, you$/ }).waitFor();
    const noGoalie = ice.getByText("No goalie yet", { exact: true });
    assert.ok(
      await noGoalie.evaluate((node) => {
        // The words alone, laid flat: the icon beside them and the slant of
        // the strip give every rectangle a top of its own.
        node.style.transform = "none";
        const tops = [...node.childNodes]
          .filter((child) => child.nodeType === Node.TEXT_NODE)
          .flatMap((text) => {
            const range = document.createRange();
            range.selectNodeContents(text);
            return [...range.getClientRects()].map((r) => r.top);
          });
        node.style.transform = "";
        // One rectangle for each run of text; a second line has another top.
        return new Set(tops).size === 1;
      }),
      "No goalie stays together on small phones",
    );
    const bottom =
      width >= 768 ? page.viewportSize().height : (await dock.boundingBox()).y;
    for (const controls of [
      ice.getByRole("group", { name: /^Your answer/ }),
      ...(width >= 390
        ? [main.getByRole("button", { name: /^Bears, in or out\?/ })]
        : []),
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
    await ice.getByText(/in 37 min/).waitFor();
    assert.deepEqual(await ice.boundingBox(), screen);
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
      // Without a published lineup the game and its answer still stand.
      home.hero.lineup = null;
      await page.reload({ waitUntil: "domcontentloaded" });
      await late.waitFor();
      await accountTrigger(page)
        .and(page.locator(`[aria-label$=" ${numeral}"]`))
        .waitFor();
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
      await late.waitFor();
      await settle(page);
      assert.equal(requests, 1);
      // Once it has failed, the list of apps says who this is.
      await header
        .getByRole("button", {
          name: `My account, Hollander ${numeral}`,
          exact: true,
        })
        .waitFor();
    }
    if (width === 390) {
      const skip = page.getByRole("button", {
        name: /^Skip to (next|page)$/,
      });
      await skip.focus();
      await page.keyboard.press("Enter");
      await page.locator("main h1:focus").waitFor();
      await page.keyboard.press(tabKey(page));
      assert.ok(
        await page.locator("main :focus-visible").count(),
        "Tab after Skip reaches the page, past both bars",
      );
      await late.focus();
      await page.keyboard.press("Enter");
      // The minutes stand in the page, in the place of the answer. A press saves and closes.
      const onTime = ice.getByRole("button", { name: "On time", exact: true });
      await onTime.focus();
      await page.keyboard.press("Enter");
      await late.and(page.locator(":focus")).waitFor();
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
    if (width === 820) {
      // Somebody who travels reads the sub offer at their own clock too.
      await main.getByRole("button", { name: /^Can you sub\?/ }).click();
      // Open, the offer is named after its game.
      const offer = main.getByRole("region", { name: /vs Wolves/ });
      await offer.getByText(/Answer by /).waitFor();
      await offer.getByText(/ at the rink$/).waitFor();
      await settle(page);
      await page.screenshot({ path: `${output}/player-away-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
}
