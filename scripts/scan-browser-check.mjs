import assert from "node:assert/strict";
import { chromium } from "playwright";
import { staffProfile } from "./staff-fixture.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const guild = "100000000000000002";
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const sharpener = {
    administrator: false,
    operator: true,
    manager: false,
    scheduler: false,
  };
  await page.route(`${origin}/api/profile?*`, (route) =>
    staffProfile(route, ["sharpening"], sharpener),
  );
  const other = "100000000000000003";
  const servers = [
    { id: guild, name: "North Shore", ...sharpener },
    { id: other, name: "Blue Ice", ...sharpener },
  ];
  await page.route(`${origin}/api/servers`, (route) =>
    route.fulfill({ json: { servers } }),
  );
  await page.route(`${origin}/api/apps`, (route) =>
    route.fulfill({
      json: {
        apps: ["player", "sharpening"].map((id) => ({
          id,
          servers: servers.map(({ id: guildId, name }) => ({
            guildId,
            name,
            identity:
              id === "player"
                ? { name: "Jamie", number: guildId === guild ? "00" : "0" }
                : undefined,
          })),
        })),
      },
    }),
  );
  await page.route(`${origin}/api/sharpening-events**`, (route) =>
    route.fulfill({ status: 401, json: { error: "Sign in with Discord." } }),
  );
  await page.goto(`${origin}/apps/sharpening?guild=${guild}`);
  const alert = page.getByRole("alert");
  await alert.getByText("Sign in with Discord.").waitFor();
  assert.equal(await alert.getByRole("button", { name: "Retry" }).count(), 0);
  const signIn = alert.getByRole("link", { name: "Sign in", exact: true });
  assert.match(
    (await signIn.getAttribute("href")) ?? "",
    /^(\/signin|\/auth\/discord|https?:\/\/[^/]+\/)/,
  );
  assert.match(
    decodeURIComponent((await signIn.getAttribute("href")) ?? ""),
    /apps\/sharpening/,
  );
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );

  // A camera prompt can stay open indefinitely. Cancel must release even a late grant.
  await page.addInitScript(() => {
    window.blockCamera = false;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => {
          if (window.blockCamera)
            return Promise.reject(
              new DOMException("Denied", "NotAllowedError"),
            );
          return new Promise((resolve) => {
            window.grantCamera = () =>
              resolve({
                getTracks: () => [
                  {
                    stop() {
                      window.released = true;
                    },
                  },
                ],
              });
          });
        },
      },
    });
  });
  const now = Math.floor(Date.now() / 1000);
  const current = {
    id: "100000000000000020",
    description: "Saturday skate",
    startsAt: now,
    endsAt: now + 3600,
  };
  const next = {
    id: "100000000000000021",
    description: "Evening skate",
    startsAt: now + 7200,
    endsAt: now + 10800,
  };
  let gone = false;
  const opened = [];
  await page.route(`${origin}/api/sharpening-events**`, (route) => {
    const selected = new URL(route.request().url()).searchParams.get("guild");
    return route.fulfill({
      json: {
        operatorId: "100000000000000010",
        timeZone: "America/Los_Angeles",
        events: selected === guild ? [current, next] : [],
      },
    });
  });
  await page.route(`${origin}/api/event-roster**`, (route) => {
    const query = new URL(route.request().url()).searchParams;
    const session = query.get("event") === current.id ? current : next;
    opened.push([query.get("guild"), query.get("event")]);
    if (gone && session === current)
      return route.fulfill({
        status: 400,
        json: { error: "Event not found." },
      });
    return route.fulfill({
      json: {
        ...session,
        timeZone: "America/Los_Angeles",
        slotMinutes: 5,
        capacity: 6,
        workOpen: true,
        status: "scheduled",
        offers: { sent: 0, reserved: 0, open: 0 },
        reservations: [],
        walkups: [],
      },
    });
  });
  const by = (role, name, scope = page) =>
    scope.getByRole(role, { name, exact: true });
  const click = (name, scope) => by("button", name, scope).click();
  const heading = (event) => by("heading", event.description).waitFor();
  await page.goto(`${origin}/apps/sharpening?guild=${guild}`);
  await heading(current);
  await by("img", "Jersey 00", by("link", "Account")).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await click("Scan label");
  await page.waitForFunction(() => !!window.grantCamera);
  await click("Cancel");
  await heading(current);
  await page.evaluate(() => window.grantCamera());
  await page.waitForFunction(() => window.released);
  assert.equal(await page.locator("video").count(), 0);
  await page.evaluate(() => {
    window.blockCamera = true;
  });
  await click("Scan label");
  const blocked = by("dialog", "Camera blocked");
  await blocked.waitFor();
  await by("button", "Try again", blocked).waitFor();
  await click("Find player", blocked);
  const manual = by("dialog", "Find player");
  await by("searchbox", "Search for a player", manual).waitFor();
  await page.keyboard.press("Escape");
  await heading(current);
  await page.keyboard.press("/");
  await manual.waitFor();
  await page.keyboard.press("Escape");
  await heading(current);

  // Losing the event while the prompt is open must close the scanner,
  // preserve the reason, and never silently start another session.
  await page.evaluate(() => {
    window.blockCamera = false;
    window.grantCamera = undefined;
    window.released = false;
  });
  await click("Scan label");
  await page.waitForFunction(() => !!window.grantCamera);
  gone = true;
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await page
    .getByText("This session is no longer available.", { exact: true })
    .waitFor();
  assert.equal(await page.locator("video").count(), 0);
  await page.evaluate(() => window.grantCamera());
  await page.waitForFunction(() => window.released);
  assert.equal(await by("button", "Scan label").count(), 0);
  await click(next.description);
  await heading(next);
  assert.equal(new URL(page.url()).searchParams.get("event"), next.id);
  await click("Switch server, North Shore");
  await by("dialog", "Switch server")
    .getByRole("button", { name: /Blue Ice/ })
    .click();
  await by("img", "Jersey 0", by("link", "Account")).waitFor();
  await page.getByText("No upcoming sessions.", { exact: true }).waitFor();
  const switched = new URL(page.url()).searchParams;
  assert.equal(switched.get("guild"), other);
  assert.equal(switched.has("event"), false);
  assert.ok(
    opened.every(
      ([id, event]) => id === guild && [current.id, next.id].includes(event),
    ),
  );
  await page.goBack();
  await heading(next);
  await by("img", "Jersey 00", by("link", "Account")).waitFor();
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
