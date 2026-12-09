import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";
import jsQR from "jsqr";
import { chromium } from "playwright";
import { labelSize, labelSvg } from "../src/labels.ts";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-profile-review";
await fs.mkdir(output, { recursive: true });
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const guildId = "100000000000000002";
const labelIcon = (
  await fs.readFile(new URL("../assets/icon-128.png", import.meta.url))
).toString("base64");
const logo = `data:image/png;base64,${(await fs.readFile(new URL("../assets/emojis/sharpen_team.png", import.meta.url))).toString("base64")}`;
const team = {
  id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
  name: "Ice Owls",
  role_id: "100000000000000500",
  logo_emoji_id: "100000000000000007",
  logo_emoji_name: "team_ice_owls",
  label_color: "#E6D3C3",
};
const labels = [
  {
    id: "b3fb3570-735e-40dc-8fac-ac79a9e3ca13",
    code: "0123456789AB",
    profile_id: "100000000000000004",
    label: "Left skate",
    created_at: 1900000000000,
    batch_id: "batch",
    revoked_at: null,
  },
  {
    id: "aa761da5-b80b-40ba-9d3e-8a0c3248ab70",
    code: "9876543210AB",
    profile_id: null,
    label: "Skates",
    created_at: 1900000000000,
    batch_id: "batch",
    revoked_at: null,
  },
];
const profile = {
  discord_id: "100000000000000004",
  discord_name: "Alex S",
  person: {
    id: "431ea52a-0001-4000-8000-000000000001",
    name: "Alex Skater",
    number: "87",
    team_id: team.id,
    team_override: "",
  },
  registered_at: 1893499200000,
  preferred_hollow: "radius-5_8",
  current_hollow: "radius-1_2",
  team,
  team_name: team.name,
  codes: labels.filter((l) => l.profile_id).map((l) => ({ ...l })),
  reservations: [
    {
      session_id: "100000000000000050",
      description: "Friday game",
      channel_id: "100000000000000003",
      starts_at: Date.now() / 1000 + 3600,
      slot: 2,
      hollow_id: "radius-5_8",
      completed_at: null,
      cancelled: 0,
      hollow_change: 1,
    },
  ],
  history: [
    {
      id: 1,
      session_id: "old",
      description: "Wednesday game",
      hollow_id: "radius-1_2",
      created_at: 1893499200000,
      cycles: 8,
    },
  ],
  used_hollows: [
    { hollow_id: "radius-1_2", completed: 1, last_used: 1893499200000 },
  ],
};
// Decode every physical size and variant, including the smallest print at 150 DPI.
for (const height of [1, 1.25, 1.5])
  for (const variant of ["compact", "player", "team"]) {
    const svg = labelSvg(
      profile,
      labels[0].code,
      variant,
      logo,
      undefined,
      height,
    );
    for (const dpi of [150, 300]) {
      const png = new Resvg(svg, {
        fitTo: { mode: "height", value: Math.round(height * dpi) },
        font: {
          fontFiles: [
            new URL("../assets/fonts/Jersey93.ttf", import.meta.url).pathname,
          ],
          loadSystemFonts: true,
        },
      }).render();
      const result = jsQR(
        new Uint8ClampedArray(png.pixels),
        png.width,
        png.height,
      );
      assert.equal(
        result?.data,
        `HTTPS://SHARPEN.VLAD.GG/S/${labels[0].code}`,
        `${height}in ${variant} ${dpi}dpi QR decode`,
      );
      if (dpi === 300)
        await fs.writeFile(
          `${output}/label-${variant}-${height}.png`,
          png.asPng(),
        );
    }
  }
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  for (const [device, width, height] of [
    ["phone", 390, 844],
    ["tablet", 768, 1024],
    ["desktop", 1440, 1000],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    page.on("pageerror", (e) => errors.push(e.message));
    const writes = [];
    const profileRequests = [];
    let profileFixture = structuredClone(profile);
    const inventory = structuredClone(labels);
    let writeFailure = false;
    let signedIn = true;
    await page.route(`${origin}/team-logos/**`, (route) =>
      route.fulfill({
        path: new URL("../assets/emojis/sharpen_team.png", import.meta.url)
          .pathname,
        contentType: "image/png",
      }),
    );
    await page.route(`${origin}/api/**`, async (route) => {
      const u = new URL(route.request().url());
      const common = { csrf: "fixture-csrf", guildId, operator: true };
      if (
        u.pathname === "/api/servers" ||
        u.pathname === "/api/profile-servers"
      )
        return route.fulfill({
          status: signedIn ? 200 : 401,
          json: signedIn
            ? { servers: [{ id: guildId, name: "Ice Owls" }] }
            : { error: "Sign in with Discord." },
        });
      if (u.pathname === "/api/profile") {
        if (!signedIn)
          return route.fulfill({
            status: 401,
            json: { error: "Sign in with Discord." },
          });
        profileRequests.push(u);
        if (
          u.searchParams.has("id") &&
          u.searchParams.get("id") !== profile.discord_id
        )
          return route.fulfill({
            status: 400,
            json: { error: "Profile not found." },
          });
        return route.fulfill({
          json: {
            ...common,
            profile: profileFixture,
            teams: [team],
            hollows: fixture.hollows,
          },
        });
      }
      if (u.pathname === "/api/profiles")
        return route.fulfill({
          json: {
            ...common,
            profiles: [profile],
            hollows: fixture.hollows,
            total: 1,
            sync: { completedAt: 1893499200000 },
          },
        });
      if (u.pathname === "/api/dashboard")
        return route.fulfill({ json: fixture });
      if (u.pathname === "/api/label")
        return route.fulfill({ json: { guildId } });
      if (u.pathname === "/api/labels")
        return route.fulfill({
          json: {
            ...common,
            labels: inventory,
            labelIcon,
            total: inventory.length,
            batches: [
              { batch_id: "batch", created_at: 1900000000000, count: 2 },
            ],
          },
        });
      if (u.pathname === "/api/label-details") {
        const label =
          inventory.find((l) => l.code === u.searchParams.get("code")) ||
          inventory[0];
        return route.fulfill({
          json: {
            ...common,
            label,
            profile: label.profile_id ? profileFixture : null,
          },
        });
      }
      if (u.pathname === "/api/teams")
        return route.fulfill({
          json: {
            ...common,
            teams: [team],
            roles: [{ id: team.role_id, name: team.name }],
            emojis: [{ id: team.logo_emoji_id, name: team.logo_emoji_name }],
          },
        });
      if (u.pathname === "/api/team-logo") {
        const body = route.request().postDataJSON();
        assert.equal(body.teamName, team.name);
        assert.equal(body.image, logo);
        return route.fulfill({
          json: {
            emoji: { id: "100000000000000008", name: "team_ice_owls_new" },
          },
        });
      }
      if (u.pathname === "/api/profile-label") {
        const code = u.searchParams.get("code");
        const linked = inventory.find((l) => l.code === code)?.profile_id;
        return route.fulfill({
          contentType: "image/svg+xml",
          body: labelSvg(
            linked
              ? {
                  ...profileFixture,
                  codes: inventory.filter((l) => l.profile_id),
                }
              : null,
            code,
            u.searchParams.get("variant") || "compact",
            logo,
            undefined,
            Number(u.searchParams.get("size") || 1.25),
          ),
        });
      }
      if (u.pathname === "/api/profile-action") {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        if (writeFailure) {
          writeFailure = false;
          return route.fulfill({
            status: 503,
            json: { error: "Unable to confirm sharpening." },
          });
        }
        if (payload.action === "label-assign") {
          const label = inventory.find((l) => l.code === payload.code);
          label.profile_id = payload.profileId;
          label.label = payload.label;
        }
        if (payload.action === "profile-preference")
          profileFixture.preferred_hollow = payload.preferredHollow;
        return route.fulfill({ json: { saved: true, batchId: "batch" } });
      }
      throw new Error(`Unexpected route ${u.pathname}`);
    });
    async function screenshot(name) {
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${device}: ${name} overflow`,
      );
      await page.screenshot({
        path: `${output}/${device}-${name}.png`,
        fullPage: true,
      });
    }
    for (const [path, heading] of [
      ["profiles", "People"],
      ["profile", "My Profile"],
      ["teams", "Teams"],
      ["labels", "Labels"],
    ]) {
      await page.goto(`${origin}/${path}?guild=${guildId}`);
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      if (path === "profile") {
        assert.equal(profileRequests.at(-1)?.searchParams.has("id"), false);
        await page
          .getByRole("button", { name: "Change hollow", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("combobox", { name: "Server", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page.locator(".profile-summary .hollow-value img").count(),
          1,
        );
      }
      if (path === "teams") {
        await page.getByRole("button", { name: "Edit team" }).click();
        const teamDialog = page.getByRole("dialog", {
          name: "Edit team",
          exact: true,
        });
        assert.equal(await teamDialog.locator(".team-logo").count(), 1);
        await screenshot("team-logo");
        await teamDialog
          .locator('input[type="file"]')
          .setInputFiles(
            new URL("../assets/emojis/sharpen_team.png", import.meta.url)
              .pathname,
          );
        await teamDialog.getByText("Logo uploaded.", { exact: true }).waitFor();
        assert.equal(
          await teamDialog.locator(".team-logo").getAttribute("src"),
          "/team-logos/100000000000000008.png",
        );
        await teamDialog
          .getByRole("button", { name: "Save team", exact: true })
          .click();
        await teamDialog.waitFor({ state: "hidden" });
        assert.equal(writes.at(-1).logoEmojiId, "100000000000000008");
      }
      await screenshot(path);
    }
    await page.evaluate(() => {
      window.print = () => {
        window.didPrint = true;
      };
    });
    await page
      .getByRole("button", { name: "Create batch", exact: true })
      .click()
      .catch(async (error) => {
        console.error(await page.locator("body").textContent());
        throw error;
      });
    const create = page.getByRole("dialog", {
      name: "Create label batch",
      exact: true,
    });
    await create
      .getByRole("spinbutton", { name: "New labels", exact: true })
      .fill("2");
    await create
      .getByRole("button", { name: "Create batch", exact: true })
      .click()
      .catch(async (error) => {
        console.error(await page.locator("body").textContent());
        throw error;
      });
    await page.waitForURL((url) => url.searchParams.get("batch") === "batch");
    await page
      .getByRole("button", { name: "Print batch", exact: true })
      .click();
    await page.waitForFunction(() => window.didPrint === true);
    assert.equal(await page.locator(".print-sheet img").count(), 2);
    const source = await page
      .locator(".print-sheet img")
      .first()
      .getAttribute("src");
    const svg = decodeURIComponent(source.slice(source.indexOf(",") + 1));
    const rendered = new Resvg(svg, {
      fitTo: { mode: "height", value: 188 },
    }).render();
    assert.equal(
      jsQR(
        new Uint8ClampedArray(rendered.pixels),
        rendered.width,
        rendered.height,
      )?.data,
      `HTTPS://SHARPEN.VLAD.GG/S/${labels[0].code}`,
    );
    await page.emulateMedia({ media: "print" });
    const bounds = await page.locator(".print-sheet img").first().boundingBox();
    assert.equal(Math.round(bounds.width), 120);
    assert.equal(Math.round(bounds.height), 120);
    await page.emulateMedia({ media: "screen" });

    await page.getByRole("link", { name: "Assign label", exact: true }).click();
    const editor = page.getByRole("dialog", {
      name: `Label ${labels[1].code}`,
      exact: true,
    });
    await editor
      .getByRole("searchbox", { name: "Search for a player" })
      .fill("87");
    await editor.getByRole("button", { name: /Alex Skater/ }).click();
    await editor.getByLabel("Skate", { exact: true }).fill("Right skate");
    await editor
      .getByRole("button", { name: "Assign label", exact: true })
      .click();
    await editor
      .getByRole("status")
      .filter({ hasText: "Label assigned." })
      .waitFor();
    assert.equal(writes.at(-1).action, "label-assign");
    assert.equal(writes.at(-1).expectedProfileId, null);
    await editor.getByLabel("Design", { exact: true }).selectOption("team");
    await editor.getByRole("img", { name: "Skate label preview" }).waitFor();
    await screenshot("label-design");

    await page.goto(`${origin}/s/${labels[0].code}`);
    const review = page.getByRole("dialog", {
      name: "Alex Skater",
      exact: true,
    });
    await review.waitFor();
    assert.equal(
      await review.getByLabel("Passes per blade").inputValue(),
      "10",
    );
    await review.getByRole("combobox", { name: "Actual hollow" }).click();
    await page
      .getByRole("option", {
        name: fixture.hollows.find((h) => h.id === "fire-1_2").label,
        exact: true,
      })
      .click();
    const before = writes.length;
    await review.getByRole("button", { name: "Complete reservation" }).click();
    await review.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(writes.length, before);
    await review.getByRole("button", { name: "Complete reservation" }).click();
    await screenshot("scanner-confirm-passes");
    writeFailure = true;
    await review.getByRole("button", { name: "Confirm 10 passes" }).click();
    await review
      .getByRole("alert")
      .filter({ hasText: "Unable to confirm" })
      .waitFor();
    await review.getByRole("button", { name: "Confirm 10 passes" }).click();
    await review.waitFor({ state: "hidden" });
    assert.equal(writes.at(-1).hollow, "fire-1_2");
    assert.equal(writes.at(-1).cyclesPerBlade, 10);
    assert.equal(writes.at(-1).hollowChangeConfirmed, true);
    assert.equal(writes.at(-1).requestId, writes.at(-2).requestId);

    await page.addInitScript(() => {
      class Detector {
        static async getSupportedFormats() {
          return ["qr_code"];
        }
        async detect() {
          return window.testQr ? [{ rawValue: window.testQr }] : [];
        }
      }
      Object.defineProperty(globalThis, "BarcodeDetector", {
        value: Detector,
        configurable: true,
      });
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: async () => {
          const canvas = document.createElement("canvas");
          canvas.width = 390;
          canvas.height = 844;
          const stream = canvas.captureStream(10);
          const context = canvas.getContext("2d");
          context.fillStyle = "#243c4b";
          context.fillRect(0, 0, 390, 844);
          window.testCamera = stream;
          return stream;
        },
      });
    });
    await page.goto(`${origin}/scan?guild=${guildId}`);
    await page.getByRole("button", { name: "Start camera" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Scanner ready" })
      .waitFor();
    await screenshot("scanner-camera");
    assert.deepEqual(
      await page.locator(".scanner video").evaluate((video) => {
        const box = video.getBoundingClientRect();
        return [box.width, box.height];
      }),
      [width, height],
    );
    await page.evaluate((code) => {
      window.testQr = code;
    }, labels[0].code);
    await review.waitFor();
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Scanner ready" })
      .waitFor();
    await page.evaluate((code) => {
      window.testQr = code;
    }, labels[1].code);
    await review.waitFor();
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await page.keyboard.press("/");
    const lookup = page.getByRole("dialog", {
      name: "Find player",
      exact: true,
    });
    const search = lookup.getByRole("searchbox", {
      name: "Search for a player",
    });
    await search.fill("Ice Owls");
    await lookup.getByRole("button", { name: /Alex Skater/ }).waitFor();
    await search.press("ArrowDown");
    await page.keyboard.press("Enter");
    await review.waitFor();
    await screenshot("scanner-lookup-result");
    await review.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Options", exact: true }).click();
    await page.getByRole("link", { name: "Exit scanner", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/dashboard");
    assert.equal(
      await page.evaluate(() => window.testCamera.getTracks()[0].readyState),
      "ended",
    );

    profileFixture = {
      ...profileFixture,
      registered_at: null,
      person: { ...profileFixture.person, name: "", number: "" },
      preferred_hollow: null,
      current_hollow: null,
    };
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page
      .getByRole("button", { name: "Set up profile", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Set up profile", exact: true })
      .waitFor();
    if (device === "phone") {
      signedIn = false;
      await page.route(`${origin}/auth/discord?*`, (route) =>
        route.fulfill({ body: "Discord authorization" }),
      );
      await page.goto(`${origin}/profile?guild=${guildId}`);
      await page.waitForURL((url) => url.pathname === "/auth/discord");
      assert.equal(
        new URL(page.url()).searchParams.get("next"),
        `/profile?guild=${guildId}`,
      );
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(labelSize("compact"), [31.75, 31.75]);
  console.log(
    "Profiles: 3 widths, assignment, hollow warning, scanner upload, 18 print decodes passed.",
  );
} finally {
  await browser.close();
}
