import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publicUrl } from "../src/hosts.ts";
import {
  accountPanel,
  closeAccount,
  openAccount,
  toPlace,
} from "./account-controls.mjs";
import { setTextScale } from "./player-checks/fixture.mjs";

export const digest = (...parts) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

export function phoneAgenda(app, guild, now, teams, entries) {
  const at = now * 1000;
  return {
    app,
    guild,
    teams,
    entries,
    scope: digest("hockey", guild, "200000000000000001"),
    zone: "America/Los_Angeles",
    at,
    from: at - 86400000,
    to: at + 45 * 86400000,
    expires: at + 12 * 3600000,
  };
}

export const userAgent = (product, platform) =>
  `Mozilla/5.0 SharpenAuth/2 SharpenNative/1 ${platform} ${product}${platform === "Android" ? " play" : ""}`;

export const button = (where, name) =>
  where.getByRole("button", { name, exact: true });

/** Where focus lands on the account page: its title in the side, inside it as a sheet. */
export const onAccount = (page) => {
  const name = { name: "Sign-in and account", exact: true };
  return page
    .getByRole("heading", name)
    .and(page.locator(":focus"))
    .or(page.getByRole("dialog", name).and(page.locator(":focus")))
    .or(page.getByRole("dialog", name).locator(":focus"));
};

/** Below the desktop width Settings is a modal sheet: shut it before the header. */
export async function closeSettings(page) {
  const sheet = page.locator(".shell-side--sheet");
  if (!(await sheet.count())) return false;
  await button(sheet, "Close").click();
  await sheet.waitFor({ state: "detached" });
  return true;
}

// The installed apps have no app chooser. Account actions must remain
// reachable in Settings, including when a phone has no calendar access.
export async function accountControls(page, shot) {
  const settings = page.locator(".stride-settings");
  const row = (name) => settings.getByRole("link", { name, exact: true });
  await row("Sign-in and account").waitFor();
  // The list is the index of the settings pages.
  assert.deepEqual(
    await settings.locator(".list-row__name").allTextContents(),
    [
      "Sub requests",
      "Discord reminders",
      "Blocked people",
      "Trips and alarms",
      "Credits",
      "Rulebook",
      "Report",
      "Sign-in and account",
    ],
  );
  assert.equal(
    await row("Report").evaluate((link) => link.href),
    new URL(
      publicUrl("/signin?report=abuse", new URL(page.url()).origin),
      new URL(page.url()).origin,
    ).href,
  );
  const insets = await page.evaluate(() =>
    [...document.querySelectorAll(".stride-settings .list-row")].map(
      (row) =>
        row.querySelector(".list-row__lead svg").getBoundingClientRect().left -
        row.closest(".layer-body").getBoundingClientRect().left,
    ),
  );
  assert.ok(
    insets.every((value) => value >= 16),
    `Settings icons clear the panel edge ${JSON.stringify(insets)}`,
  );
  await closeSettings(page);
  // The theme is on the account card, which opens over every page.
  const theme = {
    async click() {
      const panel = await openAccount(page);
      await button(panel, "Theme").click();
    },
  };
  const picker = accountPanel(page).getByRole("region", {
    name: "Theme",
    exact: true,
  });
  await theme.click();
  await picker.getByRole("radio", { name: "Pride" }).locator("..").click();
  await button(picker, "Undo").click();
  await picker.locator(".shell-theme__undo").waitFor({ state: "hidden" });
  await shutTheme(page, picker);
  await iconControls(page, theme, shot);
  await toPlace(page, "Settings");
  await row("Sign-in and account").click();
  await onAccount(page).waitFor();
  // Share the current subpage, even after navigating inside the same WebView.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data) => {
        window.sharedPage = data;
      },
    });
  });
  await button(page, "Share link").click();
  assert.equal(new URL(page.url()).searchParams.get("tab"), "account");
  assert.deepEqual(await page.evaluate(() => window.sharedPage), {
    url: page.url(),
  });
  await page.evaluate(() => {
    delete navigator.share;
  });
  assert.equal(await page.getByRole("link", { name: /^Open in / }).count(), 0);
  const origin = new URL(page.url()).origin;
  for (const [name, path] of [["Delete account", "/signin?delete=account"]]) {
    const link = page.getByRole("link", { name, exact: true });
    assert.equal(
      await link.evaluate((n) => n.href),
      new URL(publicUrl(path, origin), origin).href,
    );
  }
  const back = button(page, "Back to Settings");
  await back.waitFor();
  await signInControls(page, shot);
  await linkControls(page, shot);
  // Linking takes the arrow away: Close leads to the list it was opened from.
  assert.equal(await back.count(), 0);
  await button(page, "Close").click();
  await row("Trips and alarms").click();
  await phoneFeatures(page, shot);
  await back.click();
  const blocks = `${origin}/api/people/blocks**`;
  const api = (route) =>
    route.fulfill({
      json: { players: [], blocked: [{ id: "block-1", name: "Sam", at: 1 }] },
    });
  await page.route(blocks, api);
  try {
    await row("Blocked people").click();
    await page.getByRole("heading", { name: "Blocked people" }).waitFor();
    await button(page, "Unblock Sam").click();
    await page.getByRole("dialog", { name: "Unblock Sam?" }).waitFor();
    await page.keyboard.press("Escape");
    await button(page, "Unblock Sam").waitFor();
    await back.click();
    await row("Blocked people").waitFor();
  } finally {
    await page.unroute(blocks, api);
  }
}

/** The sheet of what this phone offers the app: search, and widgets on Android. */
export async function phoneFeatures(page, shot) {
  await button(page, "Phone features").click();
  const features = page.getByRole("dialog", { name: "Phone features" });
  const search = features.getByRole("switch", {
    name: "Search for rinks and rules",
  });
  await search.waitFor();
  const apple = await page.evaluate(() =>
    navigator.userAgent.includes(" iOS "),
  );
  assert.match(
    await features.textContent(),
    apple ? /Spotlight.*team event locations/ : /rinks and rulebook entries/,
  );
  const widgetPicker = features.getByRole("combobox", { name: "Widget" });
  const add = button(features, "Add widget");
  if (apple) {
    assert.equal(await widgetPicker.count(), 0);
    assert.equal(await add.count(), 0);
  } else {
    const player = await page.evaluate(() =>
      window.phoneState.features.includes("widgetKit"),
    );
    const widgetCalls = () =>
      page.evaluate(() =>
        window.phoneCalls
          .map(({ action }) => action)
          .filter((action) => action.startsWith("widget")),
      );
    const choices = [
      ["Next game", "widget"],
      ["Schedule", "widgetSchedule"],
      [player ? "Training" : "Practice", "widgetTraining"],
      player ? ["My kit", "widgetKit"] : ["Roll call", "widgetRoll"],
    ];
    await widgetPicker.waitFor();
    const before = await widgetCalls();
    for (const [i, [choice, action]] of choices.entries()) {
      await widgetPicker.click();
      const options = page.getByRole("option");
      await options.first().waitFor();
      assert.deepEqual(
        await options.allTextContents(),
        choices.map(([label]) => label),
      );
      await page.getByRole("option", { name: choice, exact: true }).click();
      assert.equal((await widgetCalls()).length, before.length + i);
      const size = page.viewportSize();
      if (action === "widgetTraining" && size.width >= 1100) {
        // Let the desktop popup finish closing before switching to a phone.
        await page.locator(".select-positioner").waitFor({ state: "hidden" });
        const close = async () => {
          await button(features, "Close").click();
          await features.waitFor({ state: "hidden" });
        };
        // Stride's settings leave the side for a sheet, which would open over
        // this one. Open it again on the narrow screen.
        await close();
        try {
          await page.setViewportSize({ width: 390, height: 844 });
          await page
            .locator(".shell-side--task")
            .waitFor({ state: "detached" });
          await button(page, "Phone features").click();
          await shot("widget-training");
          await page.setViewportSize({ width: 320, height: 680 });
          await setTextScale(page, 200);
          await add.scrollIntoViewIfNeeded();
          for (const control of [widgetPicker, add]) {
            assert.ok(
              await control.evaluate((node) => {
                const box = node.getBoundingClientRect();
                return (
                  box.left >= 0 &&
                  box.right <= innerWidth &&
                  node.scrollWidth <= node.clientWidth + 1
                );
              }),
              "The widget controls fit a narrow screen at double text size",
            );
          }
          await shot("widget-large-text");
        } finally {
          await setTextScale(page, null);
          await close();
          await page.setViewportSize(size);
          await page
            .locator(".shell-side--sheet")
            .waitFor({ state: "detached" });
          await button(page, "Phone features").click();
          await widgetPicker.click();
          await page.getByRole("option", { name: choice, exact: true }).click();
        }
      }
      await add.click();
      await page.waitForFunction(
        (action) =>
          window.phoneCalls.filter((c) => c.action.startsWith("widget")).at(-1)
            ?.action === action,
        action,
      );
    }
    assert.deepEqual(await widgetCalls(), [
      ...before,
      ...choices.map(([, action]) => action),
    ]);
  }
  await shot("phone-features");
  await page.keyboard.press("Escape");
  await features.waitFor({ state: "hidden" });
}

export async function assertPickerInsets(
  dialog,
  head = ".choice-heading h1",
  content = ".shell-theme",
) {
  const edges = await dialog.evaluate(
    (panel, [head, content]) => {
      const box = panel.getBoundingClientRect();
      const rect = (selector) =>
        panel.querySelector(selector).getBoundingClientRect();
      const heading = rect(head);
      // The tray's grid spans the card; its margins are its own padding.
      const node = panel.querySelector(content);
      const style = getComputedStyle(node);
      const pad =
        content === ".shell-theme"
          ? [0, 0]
          : [
              Number.parseFloat(style.paddingLeft),
              Number.parseFloat(style.paddingRight),
            ];
      const edge = rect(content);
      const body = { left: edge.left + pad[0], right: edge.right - pad[1] };
      return [
        heading.left - box.left,
        body.left - box.left,
        box.right - body.right,
      ];
    },
    [head, content],
  );
  assert.ok(
    Math.min(...edges) >= 14 && Math.max(...edges) - Math.min(...edges) <= 1,
    `Even margins around the theme picker ${edges}`,
  );
}

/** Out of the theme tray to the card, then the card. */
async function shutTheme(page, tray) {
  await button(tray, "Back to My account").click();
  await tray.waitFor({ state: "hidden" });
  await closeAccount(page);
}

async function iconControls(page, trigger, shot) {
  const dialog = accountPanel(page).getByRole("region", {
    name: "Theme",
    exact: true,
  });
  // The app's mark heads the page: a way home in an installed app, the app switch elsewhere.
  const banner = page.getByRole("banner", { includeHidden: true });
  const mark = () =>
    banner
      .getByRole("button", { name: /, switch app$/, includeHidden: true })
      .or(banner.getByRole("link", { name: /, home$/, includeHidden: true }))
      .first()
      .innerHTML();
  const tab = () =>
    page.locator('link[rel=icon][type="image/svg+xml"]').getAttribute("href");
  const original = await mark();
  assert.match(original, /<(svg|img) /);
  const favicon = await tab();
  assert.match(favicon, /^\/app-icons\/(player|gameday)\/favicon\.svg$/);
  const option = (name) => dialog.getByRole("radio", { name, exact: true });
  const calls = () => page.evaluate(() => window.iconCalls);
  const undo = button(dialog, "Undo");
  const cookie = async () =>
    (await page.context().cookies()).some((c) => c.name === "sharpen_icon");
  // A press is kept at once; the icon never restyles the app's own marks.
  const press = async (name) => {
    const before = (await calls()).length;
    await option(name).locator("..").click();
    await page.waitForFunction(
      (count) => window.iconCalls.length > count,
      before,
    );
    assert.equal(await mark(), original);
    assert.equal(await tab(), favicon);
  };
  const open = async () => {
    await trigger.click();
    await option("App color").waitFor();
    assert.ok(await option("App color").isChecked());
    await option("App icon").check();
  };
  const close = () => shutTheme(page, dialog);
  await open();
  assert.ok(await option("Enamel").isChecked());
  await assertPickerInsets(
    dialog,
    ".shell-account__tray-head button svg",
    ".shell-theme__grid",
  );
  const image = () =>
    dialog.locator(".shell-theme__cloth img").first().getAttribute("src");
  const enamel = await image();
  await press("Clean");
  const clean = await image();
  await press("Cut Steel");
  assert.equal(new Set([clean, enamel, await image()]).size, 3);
  await shot("icon-packs");
  await undo.click();
  await dialog.locator(".shell-theme__undo").waitFor({ state: "hidden" });
  assert.equal((await calls()).at(-1), "AppIcon");
  assert.ok(await option("Enamel").isChecked());
  // A refusal says so, keeps what was worn, and Try again goes through.
  await page.evaluate(() => {
    window.failIcon = true;
  });
  await option("Cut Steel").click({ force: true });
  await dialog
    .getByRole("alert")
    .getByText("The icon didn’t change.")
    .waitFor();
  assert.ok(await option("Enamel").isChecked());
  assert.equal(await cookie(), false);
  await page.evaluate(() => {
    window.failIcon = false;
  });
  await button(dialog, "Try again").click();
  await dialog.getByRole("alert").waitFor({ state: "hidden" });
  assert.deepEqual((await calls()).slice(-2), ["AppSteel", "AppSteel"]);
  assert.equal(await mark(), original);
  assert.equal(await tab(), favicon);
  assert.equal(await cookie(), false);
  await close();
  await open();
  assert.ok(await option("Cut Steel").isChecked());
  const tiles = new Set();
  for (const value of ["Team color", "Team dark", "Team light"]) {
    await press(value);
    assert.equal(
      await dialog.getByRole("radio", { name: "Clean", exact: true }).count(),
      0,
    );
    tiles.add(
      await option(value).evaluate(
        (radio) => radio.closest(".shell-theme__look").querySelector("img").src,
      ),
    );
  }
  assert.equal(tiles.size, 3, "Each team icon has its own preview");
  await shot("team-icon");
  assert.match((await calls()).at(-1), /^Light/);
  await close();
  await open();
  assert.ok(await option("Team light").isChecked());
  await press("App color");
  assert.ok(await option("Cut Steel").isChecked());
  await press("Enamel");
  assert.equal((await calls()).at(-1), "AppIcon");
  await close();
}

const address = "player.with.a.long.address@example.com";
const linkTicket = "B".repeat(43);

export async function linkControls(page, shot) {
  // Only the visible, trusted tap may leave Settings. An automatic click
  // has no user activation in either native shell.
  const here = new URL(page.url());
  // The native link check accepts only the exact issuing Settings URL,
  // with server and Rally team. A jump to a section must not break it.
  here.searchParams.delete("tab");
  // Stride's account stands at the side of any page; linking moves the address
  // to Settings, the only one the phone apps return to.
  if (here.searchParams.get("side") === "account") {
    here.pathname = "/apps/player/settings";
    here.search = `?guild=${here.searchParams.get("guild")}`;
  }
  if (here.pathname === "/apps/player/settings")
    here.searchParams.delete("team");
  await page.evaluate(() => {
    window.phoneLinkTaps = [];
    document.addEventListener(
      "click",
      (event) => {
        const a = event.target.closest("a");
        if (a?.pathname.startsWith("/auth/link/")) {
          window.phoneLinkTaps.push({ href: a.href, trusted: event.isTrusted });
        }
      },
      true,
    );
  });
  // Rejecting the click in the DOM would also reject the native handoff.
  // Allow the navigation, then stop it locally before any provider request.
  const links = "**/auth/link/**";
  const intercept = (route) => route.fulfill({ status: 204 });
  await page.route(links, intercept);
  const taps = () => page.evaluate(() => window.phoneLinkTaps);
  const methods = page.locator(".my-methods");
  let count = 0;
  for (const name of ["Apple", "Google"]) {
    const action = button(methods, `Link ${name}`);
    await action.click();
    const modal = page.getByRole("dialog", { name: `Link ${name}?` });
    if (name === "Apple") await button(modal, "Try again").click();
    const proceed = modal.getByRole("link", { name: "Continue", exact: true });
    await proceed.waitFor();
    assert.equal(page.url(), here.href);
    assert.equal((await taps()).length, count);
    const expected = new URL(
      `/auth/link/${name.toLowerCase()}/${linkTicket}`,
      here,
    );
    expected.searchParams.set("next", here.pathname + here.search);
    assert.equal(await proceed.evaluate((a) => a.href), expected.href);
    if (name === "Apple") {
      await shot("link-apple");
      await button(modal, "Cancel").click();
      await modal.waitFor({ state: "hidden" });
      assert.equal((await taps()).length, count);
      await action.click();
    } else {
      // A user may leave Settings open while the one-use ticket expires.
      await page.clock.fastForward(61_000);
      await proceed.waitFor({ state: "hidden" });
      assert.equal((await taps()).length, count);
      await button(modal, "Try again").click();
    }
    const [navigation] = await Promise.all([
      page.waitForRequest(expected.href),
      proceed.click(),
    ]);
    assert.ok(navigation.isNavigationRequest());
    assert.equal(navigation.frame(), page.mainFrame());
    assert.equal(navigation.method(), "GET");
    assert.equal(navigation.headers().referer, undefined);
    await modal.waitFor({ state: "hidden" });
    const results = await taps();
    assert.equal(results.length, ++count);
    assert.deepEqual(results.at(-1), { href: expected.href, trusted: true });
    assert.equal(page.url(), here.href);
  }
  await page.unroute(links, intercept);
}

export async function signInControls(page, shot) {
  await page.getByRole("heading", { name: "Sign-in methods" }).waitFor();
  const add = button(page, "Add email");
  const size = page.viewportSize();
  if (size.width === 390) {
    await page.setViewportSize({ width: 320, height: 680 });
    await setTextScale(page, 200);
    try {
      await add.scrollIntoViewIfNeeded();
      assert.ok(
        await add.evaluate((button) => {
          const list = button.closest(".my-methods");
          const box = list.getBoundingClientRect();
          const action = button.getBoundingClientRect();
          return (
            list.scrollWidth <= list.clientWidth + 1 &&
            action.left >= box.left + 16 &&
            action.right <= box.right - 16
          );
        }),
        "The email action fits inside the panel at double text size",
      );
      await shot("settings-large-text");
    } finally {
      await setTextScale(page, null);
      await page.setViewportSize(size);
    }
  }
  await add.click();
  const dialog = page
    .getByRole("dialog", { name: "Add email" })
    .or(page.getByRole("region", { name: "Add email" }));
  await dialog
    .locator('input[type="email"][autocomplete="email"]')
    .fill(address);
  await button(dialog, "Send code").click();
  const code = dialog.locator(
    'input[autocomplete="one-time-code"][inputmode="numeric"]',
  );
  await code.fill("01234567");
  await shot("email-code");
  await button(dialog, "Add").click();
  await dialog.waitFor({ state: "hidden" });
  const email = page.getByText(address, { exact: true });
  await email.waitFor();
  // A receipt has no button: a tap on it puts it away.
  const receipt = page.locator(".toast-viewport .toast--success");
  await receipt.click();
  await receipt.waitFor({ state: "hidden" });
  assert.equal(await email.getAttribute("title"), address);
  assert.ok(
    await email.evaluate((el) => {
      const row = el.parentElement;
      return row.scrollWidth <= row.clientWidth + 1 && el.clientWidth > 0;
    }),
  );
  const unlink = button(page, "Remove email");
  await unlink.scrollIntoViewIfNeeded();
  await shot("sign-in-methods");
  await unlink.click();
  const remove = page.getByRole("dialog", { name: "Remove email?" });
  await button(remove, "Remove").click();
  await remove.waitFor({ state: "hidden" });
  await add.waitFor();
}

// The full client uses only its own product host, separate from club APIs.
// Exercise both steps without using a real mailbox or account.
async function ownMethods(page, origin) {
  let linked = false;
  let refused = false;
  const csrf = "fixture-only";
  await page.route(`${origin}/api/account/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    assert.equal(url.search, "");
    assert.equal(request.headers()["x-sharpen-guild"], undefined);
    if (url.pathname === "/api/account/methods") {
      assert.equal(request.method(), "GET");
      return route.fulfill({
        json: {
          csrf,
          canChange: true,
          methods: [
            { id: "discord", label: "Discord", identity: "Sam", action: null },
            {
              id: "email",
              label: "Email",
              identity: linked ? address : undefined,
              action: linked ? "remove" : "add",
            },
            { id: "apple", label: "Apple", action: "add" },
            { id: "google", label: "Google", action: "add" },
          ],
        },
      });
    }
    assert.equal(request.method(), "POST");
    assert.equal(request.headers()["x-csrf-token"], csrf);
    const data = request.postDataJSON();
    if (url.pathname === "/api/account/link-ticket") {
      assert.deepEqual(Object.keys(data), ["method"]);
      assert.ok(data.method === "apple" || data.method === "google");
      if (!refused) {
        refused = true;
        return route.fulfill({ status: 409, json: { error: "Try again." } });
      }
      return route.fulfill({ json: { ticket: linkTicket } });
    }
    if (url.pathname === "/api/account/email") {
      assert.deepEqual(data, { address });
      return route.fulfill({ json: { request: "enroll" } });
    }
    if (url.pathname === "/api/account/email/verify") {
      assert.deepEqual(data, { request: "enroll", code: "01234567" });
      linked = true;
    } else {
      assert.equal(url.pathname, "/api/account/methods/remove");
      assert.deepEqual(data, { method: "email" });
      linked = false;
    }
    return route.fulfill({ json: {} });
  });
}

// A duplicate key warns in React without raising a page error.
export function watchTripRendering(page, errors) {
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      message.text().includes("two children with the same key")
    )
      errors.push(message.text());
  });
}

// iOS replies to postMessage. Android posts the serialized reply back to the
// requesting document. Both paths run the production bridge and planner.
export async function installPhone(
  page,
  origin,
  platform,
  agenda,
  gameDay = true,
  watch = false,
  // The person has heard of every released icon, so none is announced over the page.
  iconsSeen = true,
) {
  const { app, guild, scope, at } = agenda;
  if (iconsSeen)
    await page.addInitScript((key) => {
      try {
        localStorage.setItem(key, String(Number.MAX_SAFE_INTEGER));
      } catch {}
    }, `sharpen.icon-release.${app}`);
  await ownMethods(page, origin);
  await page.route(`${origin}/api/${app}/device**`, (route) => {
    assert.equal(route.request().method(), "GET");
    assert.equal(
      new URL(route.request().url()).searchParams.get("guild"),
      guild,
    );
    return route.fulfill({ json: agenda });
  });
  await page.addInitScript(
    ({ platform, app, scope, at, gameDay, watch }) => {
      const features = [
        "calendar",
        "alerts",
        "background",
        "directions",
        "workout",
        "save",
        "follow",
        "search",
      ];
      if (platform === "iOS") features.push("drive");
      if (platform === "iOS" && watch) features.push("training");
      if (platform === "Android")
        features.push(
          "widget",
          "widgetSchedule",
          "widgetTraining",
          app === "player" ? "widgetKit" : "widgetRoll",
        );
      if (gameDay) features.push("gameDay");
      if (app === "gameday" && gameDay === "team") features.push("teamFollow");
      if (app === "player") {
        features.push("conflicts", "wake");
        if (platform === "Android") features.push("clock");
        if (platform === "iOS") features.push("reminders");
      } else features.push("print");
      const state = { features, calendar: false, alerts: false, alarms: [] };
      window.phoneCalls = [];
      window.iconCalls = [];
      window.phoneState = state;
      const reply = (wire) => {
        const command = JSON.parse(wire);
        const { id, action, enabled, plan, time, snapshot, ranges } = command;
        if (action === "icon" && command.v === 1 && typeof id === "string") {
          if (
            Object.keys(command).some(
              (key) => !["v", "id", "action", "icon"].includes(key),
            )
          )
            throw new Error("Unexpected data in icon request");
          if (command.icon) window.iconCalls.push(command.icon);
          return JSON.stringify({
            v: 1,
            id,
            ok: !window.iconsUnsupported && (!command.icon || !window.failIcon),
          });
        }
        if (
          command.v !== 1 ||
          typeof id !== "string" ||
          (action === "sync" ? snapshot.scope : command.scope) !== scope
        ) {
          throw new Error("Unexpected phone scope or command");
        }
        window.phoneCalls.push(command);
        const data = { v: 1, id, ok: true };
        if (action === "sync" && window.syncResult) {
          Object.assign(data, window.syncResult);
        } else if (action === window.deniedFeature) {
          data.ok = false;
          data.error = "denied";
        } else if (action === "training" && watch) {
          if (
            command.training.acknowledge === window.watchResult?.id &&
            command.training.acknowledge
          )
            window.watchResult = Reflect.get(window, "watchInbox")?.shift();
          data.result = window.watchResult;
        } else if (action === "conflicts" && window.conflictError) {
          data.ok = false;
          data.error = window.conflictError;
        } else if (action === "conflicts") {
          // For the public ice search, only the longer goalie trip conflicts.
          const overlap = ranges.length > 1 ? ranges[1] : ranges[0];
          data.busy = overlap ? [overlap.id] : [];
        } else if (action === "drive" && window.driveError) {
          data.ok = false;
          data.error = window.driveError;
        } else if (action === "drive") {
          data.driveMinutes = 35;
          data.estimatedAt = at;
        } else if (action === "wake" && platform === "iOS") {
          state.alarms = state.alarms.filter((a) => a.plan !== plan);
          if (enabled) state.alarms.push({ plan, time });
        } else if (action === "follow") {
          state.following = enabled ? plan : undefined;
        } else if (typeof enabled === "boolean") state[action] = enabled;
        return JSON.stringify({ ...state, ...data });
      };
      if (platform === "iOS") {
        window.webkit = {
          messageHandlers: {
            sharpenDevice: { postMessage: async (wire) => reply(wire) },
          },
        };
      } else {
        window.sharpenDevice = {
          postMessage(wire) {
            const data = reply(wire);
            queueMicrotask(() =>
              this.onmessage(new MessageEvent("message", { data })),
            );
          },
        };
      }
    },
    { platform, app, scope, at, gameDay, watch },
  );
}

export async function command(page, action) {
  const received = await page.waitForFunction(
    (name) => window.phoneCalls.findLast((c) => c.action === name),
    action,
  );
  return received.jsonValue();
}
