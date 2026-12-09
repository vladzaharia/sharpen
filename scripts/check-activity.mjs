import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export async function checkActivity(browser, origin, fixture, output) {
  const appId = "100000000000000001";
  const embedded = `https://${appId}.discordsays.com`;
  const context = await browser.newContext({
    viewport: { width: 900, height: 800 },
  });
  const page = await context.newPage();
  const errors = [];
  const writes = [];
  let operator = true;
  const own = {
    discord_id: "100000000000000010",
    discord_name: "Operator",
    person: { name: "Alex Skater", number: "87", team_override: "Ice Owls" },
    team: null,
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
                animated: false,
                url: "/emojis/files/sharpen.png",
              },
            ],
          },
        });
      assert.equal(request.headers().authorization, "Bearer activity-session");
      if (url.pathname === "/api/profile")
        return route.fulfill({
          json: {
            profile: own,
            operator,
            guildId: "100000000000000009",
            csrf: "activity-csrf",
            hollows: fixture.hollows,
            teams: [],
          },
        });
      if (url.pathname === "/api/profile-action") {
        assert.equal(request.headers()["x-csrf-token"], "activity-csrf");
        const payload = request.postDataJSON();
        writes.push(payload);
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
      assert.equal(request.headers()["x-sharpen-guild"], "100000000000000009");
      if (url.pathname === "/api/dashboard")
        return route.fulfill({ json: fixture });
      if (url.pathname === "/api/action") {
        assert.equal(request.headers()["x-csrf-token"], "activity-csrf");
        writes.push(request.postDataJSON());
        return route.fulfill({ json: { saved: true } });
      }
    }
    if (url.pathname.startsWith("/hollow-images/"))
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="20" fill="#28a07c"/></svg>',
      });
    return route.fulfill({
      response: await route.fetch({
        url: `${origin}${url.pathname}${url.search}`,
      }),
    });
  });
  const frameUrl = `${embedded}/?frame_id=frame-test&instance_id=test&platform=desktop&guild_id=100000000000000009`;
  await page.route("https://discord.com/sharpen-test", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html>
<html><body style="margin:0"><iframe title="Sharpen" src="${frameUrl}" style="width:100vw;height:100vh;border:0"></iframe>
<script>
window.addEventListener('message', (event) => {
  if (event.origin !== '${embedded}') return;
  const [opcode, payload] = event.data;
  if (opcode === 0) return event.source.postMessage([1, {cmd:'DISPATCH',evt:'READY',nonce:null,
    data:{v:1,config:{api_endpoint:'//discord.com/api',environment:'production'}}}], event.origin);
  if (opcode !== 1) return;
  let data = {};
  if (payload.cmd === 'AUTHORIZE') { window.authorizationArgs = payload.args; data = {code:'activity-code'}; }
  if (payload.cmd === 'AUTHENTICATE') data = {access_token:'activity-access',scopes:['identify'],
    expires:'2030-01-01T12:00:00Z', user:{id:'100000000000000010',username:'Operator',discriminator:'0',public_flags:0},
    application:{id:'${appId}',description:'',name:'Sharpen'}};
  if (payload.cmd === 'OPEN_EXTERNAL_LINK') {window.externalUrl = payload.args.url; data={opened:true};}
  event.source.postMessage([1,{cmd:payload.cmd,evt:null,nonce:payload.nonce,data}],event.origin);
});
</script></body></html>`,
    }),
  );
  try {
    await page.goto("https://discord.com/sharpen-test");
    const frame = page.frameLocator('iframe[title="Sharpen"]');
    await frame
      .locator("#person-card")
      .getByText("Alex Skater", { exact: true })
      .waitFor();
    assert.equal(
      await frame.locator("#profile-title").textContent(),
      "Alex Skater",
    );
    await page.screenshot({
      path: `${output}/activity-default-profile.png`,
      fullPage: true,
    });
    await frame.getByRole("link", { name: "Dashboard", exact: true }).click();
    await frame
      .getByRole("heading", { name: "Overview", exact: true })
      .waitFor();
    assert.equal(await frame.locator("#logout").isHidden(), true);
    assert.equal(
      await frame.locator("#server").inputValue(),
      "100000000000000009",
    );
    await frame.getByRole("button", { name: "Sessions", exact: true }).click();
    await frame.locator("#sessions-table summary").first().click();
    await frame
      .getByRole("button", { name: "Confirm sharpening", exact: true })
      .first()
      .click();
    await frame.locator("#completion-hollow").selectOption("radius-5_8");
    await frame.locator("#completion-pairs").fill("2");
    await frame.locator("#completion-form button[type=submit]").click();
    await frame
      .locator('#hollow-change-dialog button[value="confirm"]')
      .click();
    await frame
      .getByRole("status")
      .filter({ hasText: "Sharpening confirmed." })
      .waitFor();
    assert.equal(writes.at(-1).actualHollow, "radius-5_8");
    assert.equal(writes.at(-1).pairs, 2);
    await page.screenshot({
      path: `${output}/activity-dashboard.png`,
      fullPage: true,
    });
    const storage = await frame
      .locator("body")
      .evaluate(() =>
        [...Object.values(localStorage), ...Object.values(sessionStorage)].join(
          " ",
        ),
      );
    assert.equal(storage.includes("activity-session"), false);
    assert.equal(storage.includes("activity-access"), false);
    await frame.getByRole("link", { name: "Emojis", exact: true }).click();
    await frame.locator("#emoji-grid li").first().waitFor();
    await frame.getByRole("link", { name: "Dashboard", exact: true }).click();
    await frame
      .getByRole("heading", { name: "Overview", exact: true })
      .waitFor();
    await frame.getByRole("link", { name: "My Profile", exact: true }).click();
    await frame
      .locator("#person-card")
      .getByText("Alex Skater", { exact: true })
      .waitFor();
    assert.equal(
      await frame
        .locator("#profile-history")
        .getByText("Friday game", { exact: false })
        .count(),
      1,
    );
    await frame.locator("#edit-profile summary").click();
    await frame.locator("#person-hollow").selectOption("radius-5_8");
    const before = writes.length;
    await frame
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await frame
      .locator('#preference-confirmation button[value="cancel"]')
      .click();
    await frame
      .locator('#profile-form button[type="submit"]:enabled')
      .waitFor();
    assert.equal(writes.length, before);
    assert.equal(
      await frame.locator("#person-hollow").inputValue(),
      "radius-1_2",
    );
    await frame.locator("#person-hollow").selectOption("radius-5_8");
    await frame
      .getByRole("button", { name: "Save profile", exact: true })
      .click();
    await frame
      .locator('#preference-confirmation button[value="confirm"]')
      .click();
    await frame
      .getByRole("status")
      .filter({ hasText: "Profile saved." })
      .waitFor();
    assert.equal(writes.at(-1).action, "profile-save");
    assert.equal(writes.at(-1).preferredHollow, "radius-5_8");
    assert.equal(await frame.locator("#preference-warning").isVisible(), true);
    assert.equal(
      await frame.locator("#person-current-hollow").inputValue(),
      "radius-1_2",
    );
    await page.screenshot({
      path: `${output}/activity-profile.png`,
      fullPage: true,
    });
    operator = false;
    const memberNavigation = page.waitForEvent("framenavigated", {
      predicate: (f) => f.url().startsWith(`${embedded}/profile?`),
    });
    await frame.getByRole("link", { name: "Dashboard", exact: true }).click();
    await memberNavigation;
    await frame
      .locator("#person-card")
      .getByText("Alex Skater", { exact: true })
      .waitFor();
    assert.equal(await frame.locator("[data-operator]:visible").count(), 0);
    assert.equal(await frame.locator("#profile-history").isVisible(), true);
    await page.screenshot({
      path: `${output}/activity-member-profile.png`,
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    console.log(
      "Activity: real SDK handshake, PKCE, operator confirmation, own-profile editing, warnings, and member access passed",
    );
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
  }
}
