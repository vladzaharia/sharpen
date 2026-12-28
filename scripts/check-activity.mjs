import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publicUrl } from "../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { openAccount } from "./account-controls.mjs";
import { avatarHash, fixtureMedia, serverIcon } from "./browser-media.mjs";
import { undressed } from "./browsers.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import {
  officeDestinations,
  officeLink,
  openStaffActions,
} from "./office-navigation.mjs";
import { mePayload, openGroup } from "./player-checks/fixture.mjs";
import { asSaid } from "./said.mjs";

// The scanner's address outside Discord: its own host.
const SCANNER_URL = publicUrl("/apps/sharpening", CANONICAL_ORIGIN);

export async function checkActivity(browser, origin, fixture, output) {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 768, 1024],
    ["desktop", 1440, 1000],
  ])
    await checkActivityAt(
      browser,
      origin,
      fixture,
      output,
      name,
      width,
      height,
    );
}

// Discord owns the session, the server and the device.
async function assertDiscordAccount(panel) {
  // Inside Discord the card is the only door to the person's own page.
  assert.equal(
    await panel.getByRole("link", { name: "My profile", exact: true }).count(),
    1,
  );
  for (const name of [/^Switch server/, "Sign out", /^This (phone|tablet)/])
    assert.equal(
      await panel.getByRole("button", { name }).count(),
      0,
      String(name),
    );
  assert.equal(
    await panel.getByRole("link", { name: "Account", exact: true }).count(),
    0,
  );
}

async function checkActivityAt(
  browser,
  origin,
  fixture,
  output,
  name,
  width,
  height,
) {
  const appId = "100000000000000001";
  const embedded = `https://${appId}.discordsays.com`;
  const context = await browser.newContext({
    viewport: { width, height },
  });
  // A frame of another site reads only such a cookie.
  await context.addCookies([
    {
      ...undressed,
      domain: new URL(embedded).hostname,
      secure: true,
      sameSite: "None",
    },
  ]);
  const page = await context.newPage();
  const errors = [];
  const writes = [];
  const writeWaiters = [];
  // Resolves with the write the trigger causes, once the route handler has recorded it.
  const written = async (trigger) => {
    const landed = new Promise((resolve) => writeWaiters.push(resolve));
    await trigger();
    return landed;
  };
  let operator = true;
  const own = {
    discord_id: "100000000000000010",
    discord_name: "Operator",
    name: "Shoresy",
    avatar: avatarHash,
    person: { name: "Shoresy", number: "69", team_override: "" },
    team: { id: "club", name: "Ice Owls", logo_emoji_id: "100000000000000007" },
    team_name: "Ice Owls",
    registered_at: 1,
    preferred_hollow: "radius-1_2",
    current_hollow: "radius-1_2",
    codes: [],
    reservations: [],
    used_hollows: [{ hollow_id: "radius-1_2", completed: 1 }],
    history: [
      {
        created_at: 1893499200000,
        hollow_id: "radius-1_2",
        description: "Friday game",
        cycles: 8,
      },
    ],
  };
  const game = fixture.sessions[0];
  const booking = game.reservations.find((r) => r.name === "Carlson");
  const rosterPlayer = {
    ...own,
    discord_id: booking.user_id,
    discord_name: booking.name,
    name: booking.name,
    avatar: null,
    person: { ...own.person, name: booking.name, number: "19" },
    current_hollow: booking.hollow_id,
    preferred_hollow: booking.hollow_id,
    reservations: [
      {
        ...booking,
        session_id: game.id,
        description: game.description,
        starts_at: game.startsAt,
        cancelled: 0,
      },
    ],
    history: [],
  };
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`${embedded}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/config")
      return route.fulfill({ json: { applicationId: appId } });
    if (url.pathname === "/auth/activity") {
      const { code, verifier } = request.postDataJSON();
      const args = await page.evaluate(() => window.authorizationArgs);
      assert.equal(code, "activity-code");
      assert.equal(
        createHash("sha256").update(verifier).digest("base64url"),
        args.code_challenge,
      );
      assert.deepEqual(args.scope, ["identify"]);
      return route.fulfill({
        json: {
          session: "activity-session",
          csrf: "activity-csrf",
          access_token: "activity-access",
          expires: Date.now() + 3_600_000,
        },
      });
    }
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/emojis")
        return route.fulfill({
          json: {
            emojis: [
              {
                name: "sharpen",
                title: "Sharpen",
                url: "/emojis/files/sharpen.png",
                mention: "<:sharpen:100000000000000001>",
              },
            ],
          },
        });
      assert.equal(request.headers().authorization, "Bearer activity-session");
      if (url.pathname === "/api/apps")
        return route.fulfill({
          json: {
            apps: [
              {
                id: "gameday",
                name: "Rally",
                route: "/apps/gameday",
                embedded: "frame",
                servers: [
                  {
                    guildId: "100000000000000009",
                    name: "Harbor Hockey",
                    icon: null,
                    context: "Ice Owls",
                    today: false,
                  },
                ],
              },
              ...(operator
                ? [
                    {
                      id: "dashboard",
                      name: "Front Office",
                      route: "/dashboard",
                      embedded: "browser",
                      servers: [
                        {
                          guildId: "100000000000000009",
                          name: "Harbor Hockey",
                          icon: null,
                          context: "Operator",
                          today: false,
                        },
                      ],
                    },
                  ]
                : []),
            ],
            dashboard: [],
          },
        });
      if (url.pathname === "/api/profile") {
        assert.equal(url.searchParams.get("guild"), "100000000000000009");
        return route.fulfill({
          json: {
            profile:
              url.searchParams.get("id") === rosterPlayer.discord_id
                ? rosterPlayer
                : own,
            operator,
            administrator: operator,
            manager: operator,
            scheduler: operator,
            enabledModules: fixture.enabledModules,
            settings: operator,
            guildId: "100000000000000009",
            csrf: "activity-csrf",
            hollows: fixture.hollows,
            teams: [],
            server: {
              id: "100000000000000009",
              name: "Harbor Hockey",
              icon: serverIcon,
            },
          },
        });
      }
      if (url.pathname === "/api/profile-action") {
        assert.equal(request.headers()["x-csrf-token"], "activity-csrf");
        const payload = request.postDataJSON();
        writes.push(payload);
        for (const resolve of writeWaiters.splice(0)) resolve(payload);
        own.preferred_hollow = payload.preferredHollow;
        return route.fulfill({ json: { saved: true } });
      }
      if (url.pathname === "/api/servers")
        return route.fulfill({
          json: {
            servers: [
              { id: "100000000000000002", name: "Team" },
              { id: "100000000000000009", name: "Second team" },
            ],
          },
        });
      if (url.pathname === "/api/account/methods")
        return route.fulfill({
          json: { csrf: "activity-csrf", methods: [], canChange: false },
        });
      assert.equal(request.headers()["x-sharpen-guild"], "100000000000000009");
      if (url.pathname === "/api/event-roster") {
        assert.equal(url.searchParams.get("event"), game.id);
        return route.fulfill({
          json: {
            ...game,
            status: "scheduled",
            workOpen: true,
            walkups: [],
            walkIns: [],
            offers: { sent: 0, reserved: 0, open: 0 },
            reservations: game.reservations.map((r) => ({
              ...r,
              number: r.user_id === booking.user_id ? "19" : "",
              avatar: null,
            })),
          },
        });
      }
      if (url.pathname === "/api/dashboard")
        return route.fulfill({ json: fixture });
      if (url.pathname === "/api/settings")
        return route.fulfill({
          json: officeRead(url.searchParams, fixture) ?? {
            ...fixture,
            scope: "manager",
          },
        });
      if (url.pathname === "/api/player/me")
        return route.fulfill({
          json: {
            ...mePayload(),
            name: own.person.name,
            registration: {
              ...mePayload().registration,
              name: own.person.name,
              number: own.person.number,
            },
            csrf: "activity-csrf",
            guildId: "100000000000000009",
          },
        });
      // The player's pages write at an address of their own.
      if (["/api/action", "/api/player/action"].includes(url.pathname)) {
        assert.equal(request.headers()["x-csrf-token"], "activity-csrf");
        const payload = request.postDataJSON();
        writes.push(payload);
        for (const resolve of writeWaiters.splice(0)) resolve(payload);
        return route.fulfill({ json: { saved: true } });
      }
    }
    // A failed forward must not escape as an unhandled rejection that kills the run:
    // abort this one request and record it so the final assertion reports it.
    // A browser re-sends a read once when a reused connection is reset before any
    // byte arrives; route.fetch does not, so do the same here and log it.
    const forward = () =>
      route.fetch({ url: `${origin}${url.pathname}${url.search}` });
    const safe = ["GET", "HEAD"].includes(request.method());
    try {
      let response;
      try {
        response = await forward();
      } catch (error) {
        if (!safe || !/ECONNRESET|socket hang up/.test(error.message))
          throw error;
        console.warn(
          `re-sent ${request.method()} ${url.pathname} after a reset`,
        );
        response = await forward();
      }
      return await route.fulfill({ response });
    } catch (error) {
      errors.push(`${request.method()} ${url.pathname}: ${error.message}`);
      return route.abort().catch(() => {});
    }
  });
  const frameUrl = `${embedded}/?frame_id=frame-test&instance_id=test&platform=desktop&guild_id=100000000000000009`;
  await page.route("https://discord.com/sharpen-test", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>
<html><body style="margin:0"><iframe title="Sharpen" src="${frameUrl}" style="width:100vw;height:100vh;border:0"></iframe>
<script>
window.addEventListener('message', (event) => {
  // A message sent just before the frame navigated arrives with no source: nobody left to answer.
  if (event.origin !== '${embedded}' || !event.source) return;
  const [opcode, payload] = event.data;
  if (opcode === 0) return event.source.postMessage([1, {cmd:'DISPATCH',evt:'READY',nonce:null,
    data:{v:1,config:{api_endpoint:'//discord.com/api',environment:'production'}}}], event.origin);
  if (opcode !== 1) return;
  let data = {};
  if (payload.cmd === 'AUTHORIZE') { window.authorizationArgs = payload.args; data = {code:'activity-code'}; }
  if (payload.cmd === 'AUTHENTICATE') data = {access_token:'activity-access',scopes:['identify'],
    expires:'2030-01-01T12:00:00Z', user:{id:'100000000000000010',username:'Operator',discriminator:'0',public_flags:0},
    application:{id:'${appId}',description:'',name:'Sharpen'}};
  if (payload.cmd === 'OPEN_EXTERNAL_LINK') {
    if (window.failExternal) return event.source.postMessage([1,{cmd:payload.cmd,evt:'ERROR',nonce:payload.nonce,data:{code:1000,message:'Blocked'}}],event.origin);
    window.externalUrl = payload.args.url; data={opened:true};
  }
  event.source.postMessage([1,{cmd:payload.cmd,evt:null,nonce:payload.nonce,data}],event.origin);
});
</script></body></html>`,
    }),
  );
  await fixtureMedia(page);
  try {
    await page.goto("https://discord.com/sharpen-test");
    const frame = page.frameLocator('iframe[title="Sharpen"]');
    const go = async (label) => (await officeLink(frame, label)).click();
    // My profile is a page of its own at /apps/me.
    const onMyProfile = async () => {
      const main = frame.getByRole("main");
      await main.getByRole("heading", { name: /My profile$/ }).waitFor();
      await main
        .getByRole("heading", { name: own.person.name, exact: true })
        .waitFor();
      assert.equal(new URL(page.frames()[1].url()).pathname, "/apps/me");
    };
    // Discord has no address bar and no second tab: the header leads to the other apps.
    const toOffice = async () => {
      await frame
        .getByRole("button", { name: "Sharpen, switch app", exact: true })
        .click();
      const office = frame
        .getByRole("dialog", { name: "Switch apps" })
        .getByRole("link", { name: "Front Office", exact: true });
      const landing = new URL(await office.getAttribute("href"), embedded);
      assert.equal(landing.searchParams.get("frame_id"), "frame-test");
      await office.click();
      await frame
        .getByRole("button", { name: "Front Office, switch app", exact: true })
        .waitFor();
      // Its Home, in the same window.
      assert.equal(new URL(page.frames()[1].url()).pathname, "/dashboard");
    };
    await onMyProfile();
    await page.screenshot({ path: `${output}/activity-me-${name}.png` });
    await frame
      .getByRole("button", { name: "Sharpen, switch app", exact: true })
      .click();
    await page.screenshot({ path: `${output}/activity-me-switch-${name}.png` });
    await page.keyboard.press("Escape");
    await toOffice();
    await frame
      .getByRole("main")
      .getByRole("link", { name: "Sessions", exact: true })
      .waitFor();
    const apps = frame.getByRole("button", {
      name: "Front Office, switch app",
      exact: true,
    });
    await apps.waitFor();
    await apps.click();
    const chooser = frame.getByRole("dialog", { name: "Switch apps" });
    // The way to the apps page keeps the frame's own parameters.
    const everyApp = chooser.getByRole("link", {
      name: "My apps",
      exact: true,
    });
    const destination = new URL(await everyApp.getAttribute("href"), embedded);
    assert.equal(destination.pathname, "/apps");
    assert.equal(destination.searchParams.get("guild"), "100000000000000009");
    assert.equal(destination.searchParams.get("frame_id"), "frame-test");
    const mine = chooser.getByRole("link", { name: "My profile", exact: true });
    const personal = new URL(await mine.getAttribute("href"), embedded);
    assert.equal(personal.origin, embedded);
    assert.equal(personal.pathname, "/apps/me");
    assert.deepEqual(Object.fromEntries(personal.searchParams), {
      ...Object.fromEntries(new URL(frameUrl).searchParams),
      guild: "100000000000000009",
    });
    await mine.click();
    await onMyProfile();
    await toOffice();
    await apps.waitFor();
    const sheet = await openStaffActions(frame);
    assert.equal(
      await sheet
        .getByRole("button", { name: "Sign out", exact: true })
        .count(),
      0,
    );
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
    await go("Sessions");
    await frame
      .getByRole("link", { name: game.description, exact: true })
      .click();
    await frame
      .getByRole("link", { name: "Open session", exact: true })
      .click();
    // The session page records a pair in its own pane: what was done, then Sharpened.
    const complete = frame.getByRole("button", {
      name: "Sharpen, Carlson",
      exact: true,
    });
    const beforePicking = writes.length;
    await complete.click();
    // Front Office records beside its list: a pane where there is room, else a sheet.
    const eventEditor = frame
      .getByRole("dialog", { name: "Carlson", exact: true })
      .or(frame.getByRole("region", { name: "Carlson", exact: true }));
    await eventEditor
      .getByRole("button", { name: "Sharpened", exact: true })
      .waitFor();
    assert.equal(
      await frame.locator(".grind-session-page__head h1").textContent(),
      game.description,
    );
    assert.equal(
      await eventEditor.locator(".grind-pair__cut strong").textContent(),
      fixture.hollows
        .find((h) => h.id === booking.hollow_id)
        .label.replace('"', "″"),
    );
    await page.screenshot({
      path: `${output}/activity-event-reservation-${name}.png`,
    });
    await eventEditor
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await eventEditor.waitFor({ state: "hidden" });
    await frame
      .getByRole("button", { name: /^(Sharpen|Correct|Receipt), Carlson$/ })
      .waitFor();
    assert.equal(writes.length, beforePicking);
    await complete.click();
    await frame.getByRole("button", { name: "Hollow", exact: true }).click();
    await frame.getByRole("button", { name: /^5\/8/ }).first().click();
    const sharpened = await written(() =>
      frame
        .getByRole("button", { name: "Sharpened at 5/8″", exact: true })
        .click(),
    );
    await frame
      .getByRole("status")
      .filter({ hasText: "Carlson, sharpened" })
      .waitFor();
    assert.equal(sharpened.action, "profile-complete");
    assert.equal(sharpened.hollow, "radius-5_8");
    assert.equal(sharpened.cyclesPerBlade, 10);
    await page.screenshot({ path: `${output}/activity-dashboard-${name}.png` });
    const storage = await frame
      .locator("body")
      .evaluate(() =>
        [...Object.values(localStorage), ...Object.values(sessionStorage)].join(
          " ",
        ),
      );
    assert.equal(storage.includes("activity-session"), false);
    assert.equal(storage.includes("activity-access"), false);

    const openInGrind = () =>
      frame.getByRole("link", { name: "Scan label", exact: true }).click();
    // A pair that is done closes by itself.
    await eventEditor.waitFor({ state: "hidden" });
    await openInGrind();
    await page.waitForFunction(
      ([scanner, eventId]) =>
        window.externalUrl ===
        `${scanner}?guild=100000000000000009&event=${eventId}`,
      [SCANNER_URL, game.id],
    );
    await page.evaluate(() => {
      window.failExternal = true;
    });
    await openInGrind();
    await frame
      .getByRole("status")
      .filter({ hasText: "Unable to open the link" })
      .waitFor();
    await page.evaluate(() => {
      window.failExternal = false;
      window.externalUrl = null;
    });
    // A session may hand off to Grind. No administrative group opens a scanner.
    const staff = await officeDestinations(frame);
    assert.ok(staff.includes("Sessions"));
    assert.ok(!staff.includes("Scan"));
    assert.equal(await page.evaluate(() => window.externalUrl), null);
    await go("Emojis");
    await frame.locator("#emoji-grid li").first().waitFor();
    await frame
      .getByRole("link", { name: "Front Office", exact: true })
      .click();
    await frame
      .getByRole("main")
      .getByRole("link", { name: "Sessions", exact: true })
      .waitFor();
    const controls = await openAccount(frame);
    await assertDiscordAccount(controls);
    await page.screenshot({
      path: `${output}/activity-account-${name}.png`,
      animations: "disabled",
    });
    await controls
      .getByRole("link", { name: "My profile", exact: true })
      .click();
    await onMyProfile();
    // The hollow is a group of the page: it opens in place and says who sees it.
    const choose = async () => {
      await openGroup(frame, "Hollow");
      await frame.getByText("Sharpeners see your hollow.").waitFor();
    };
    const save = frame.getByRole("button", { name: "Save", exact: true });
    const pickHollow = async () => {
      await frame.getByRole("combobox", { name: "Preferred hollow" }).click();
      await frame.getByRole("option", { name: "5/8″", exact: true }).click();
    };
    await choose();
    await pickHollow();
    await page.screenshot({ path: `${output}/activity-hollow-${name}.png` });
    const before = writes.length;
    await frame.getByRole("button", { name: "Close", exact: true }).click();
    // A choice that was not saved is asked about before it goes.
    await frame.getByRole("button", { name: "Discard", exact: true }).click();
    assert.equal(writes.length, before);
    await choose();
    await pickHollow();
    const preferred = await written(() => save.click());
    await frame.getByText(asSaid("Hollow saved")).waitFor();
    assert.equal(preferred.action, "register");
    assert.equal(preferred.hollow, "radius-5_8");
    await toOffice();
    await page.screenshot({ path: `${output}/activity-profile-${name}.png` });
    operator = false;
    await page.setViewportSize({ width, height });
    await page.locator('iframe[title="Sharpen"]').evaluate((element) => {
      element.src += "&reopen=1";
    });
    await onMyProfile();
    await frame
      .locator(".stride-me__row > button")
      .filter({ hasText: "Hollow" })
      .waitFor();
    await page.screenshot({
      path: `${output}/activity-member-profile-${name}.png`,
    });
    assert.equal(
      await frame.getByRole("button", { name: "Menu", exact: true }).count(),
      0,
    );
    assert.equal(
      await frame
        .getByRole("navigation", { name: "Dashboard", exact: true })
        .count(),
      0,
    );
    // Discord owns the session, the server and the device: the page has no account card.
    for (const name of [/^My account/, /^Switch server/, "Sign out"])
      assert.equal(
        await frame.getByRole("button", { name }).count(),
        0,
        String(name),
      );
    await frame
      .getByRole("button", { name: "Sharpen, switch app", exact: true })
      .click();
    await chooser.getByRole("link", { name: "Rally", exact: true }).waitFor();
    assert.equal(
      new URL(await mine.getAttribute("href"), embedded).href,
      personal.href,
    );
    assert.equal(
      await chooser.getByRole("button", { name: /^Switch server/ }).count(),
      0,
    );
    const themeTrigger = chooser.getByRole("button", { name: "Theme picker" });
    const color = () =>
      frame
        .locator("html")
        .evaluate((node) =>
          getComputedStyle(node).getPropertyValue("--primary").trim(),
        );
    // What Undo must bring back.
    const kept = await color();
    await themeTrigger.click();
    const theme = frame.getByRole("dialog", { name: "Theme picker" });
    // The radio lies under its swatch: press the choice as a person does.
    const pride = theme.locator("label").filter({
      has: frame.getByRole("radio", { name: "Pride", exact: true }),
    });
    await pride.click();
    assert.ok(await pride.locator("input").isChecked());
    assert.equal(await color(), "#ff87ad");
    await page.screenshot({ path: `${output}/activity-theme-${name}.png` });
    // A choice applies at once: Undo takes it back.
    await theme.getByRole("button", { name: "Undo" }).click();
    await theme.locator(".shell-theme__undo").waitFor({ state: "hidden" });
    await theme.getByRole("button", { name: "Close", exact: true }).click();
    await themeTrigger.and(frame.locator(":focus")).waitFor();
    assert.equal(await color(), kept);
    await chooser.getByRole("link", { name: "My apps", exact: true }).click();
    await frame
      .getByRole("heading", { name: "My apps", exact: true })
      .waitFor();
    await frame.getByRole("link", { name: /Rally/ }).waitFor();
    await page.screenshot({ path: `${output}/activity-apps-${name}.png` });
    // My profile is a page of Home, in the same window.
    const more = frame.getByRole("button", { name: "More", exact: true });
    if (await more.isVisible()) await more.click();
    await frame
      .getByRole("banner")
      .getByRole("link", { name: "My profile", exact: true })
      .click();
    // A page of its own: the groups stand on it, and each opens in place.
    await openGroup(frame, "Name and number");
    await frame.getByRole("textbox", { name: "Name", exact: true }).waitFor();
    assert.equal(new URL(page.url()).origin, "https://discord.com");
    await page.screenshot({ path: `${output}/activity-profile-${name}.png` });
    assert.deepEqual(errors, []);
    console.log(
      `Activity ${name}: real SDK handshake, PKCE, operator confirmation, own-profile editing, warnings, and member access passed`,
    );
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
  }
}
