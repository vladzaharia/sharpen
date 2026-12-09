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
    let profileFixture = profile;
    let signedIn = true;
    await page.route("https://cdn.discordapp.com/**", (route) =>
      route.fulfill({
        path: new URL("../assets/emojis/sharpen_team.png", import.meta.url)
          .pathname,
        contentType: "image/png",
      }),
    );
    await page.route(`${origin}/api/**`, async (route) => {
      const u = new URL(route.request().url());
      const common = { csrf: "fixture-csrf", guildId, operator: true };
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
      if (u.pathname === "/api/label")
        return route.fulfill({ json: { guildId } });
      if (u.pathname === "/api/labels")
        return route.fulfill({
          json: { ...common, labels, labelIcon, total: labels.length },
        });
      if (u.pathname === "/api/label-details") {
        const label =
          labels.find((l) => l.code === u.searchParams.get("code")) ||
          labels[0];
        return route.fulfill({
          json: {
            ...common,
            label,
            profile: label.profile_id ? profile : null,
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
      if (u.pathname === "/api/profile-label") {
        const code = u.searchParams.get("code");
        const linked = code === labels[0].code;
        return route.fulfill({
          contentType: "image/svg+xml",
          body: labelSvg(
            linked ? profile : null,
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
        return route.fulfill({ json: { saved: true, batchId: "batch" } });
      }
      throw new Error(`Unexpected route ${u.pathname}`);
    });
    for (const path of ["profiles", "profile", "teams", "labels", "scan"]) {
      await page.goto(`${origin}/${path}?guild=${guildId}`, {
        waitUntil: "networkidle",
      });
      if (path === "profile")
        assert.equal(
          profileRequests.at(-1)?.searchParams.has("id"),
          false,
          "The own-profile link must omit a missing target ID",
        );
      await page.locator("#portal").waitFor();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${device} ${path} overflow`,
      );
      if (path === "teams") {
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        assert.equal(
          await page
            .locator("#team-dialog")
            .evaluate((n) => n.matches(":modal")),
          true,
        );
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      }
      assert.equal(
        await page.locator("#status.error:visible").count(),
        0,
        await page.locator("#status").textContent(),
      );
      await page.screenshot({
        path: `${output}/${device}-${path}.png`,
        fullPage: true,
      });
    }
    await page.goto(`${origin}/labels?guild=${guildId}`, {
      waitUntil: "networkidle",
    });
    await page
      .getByRole("button", { name: "Create batch", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "Label batch created." })
      .waitFor();
    await page.evaluate(() => {
      window.print = () => {
        window.__printed = true;
      };
    });
    await page
      .getByRole("button", { name: "Print batch", exact: true })
      .click();
    await page.waitForFunction(() => window.__printed === true);
    assert.equal(await page.locator("#print-sheet img").count(), 2);
    const source = await page
      .locator("#print-sheet img")
      .first()
      .getAttribute("src");
    assert.ok(source.startsWith("data:image/svg+xml;base64,"));
    const printed = new Resvg(Buffer.from(source.split(",")[1], "base64"), {
      fitTo: { mode: "height", value: 375 },
    }).render();
    assert.equal(
      jsQR(new Uint8ClampedArray(printed.pixels), printed.width, printed.height)
        ?.data,
      `HTTPS://SHARPEN.VLAD.GG/S/${labels[0].code}`,
    );
    await page.emulateMedia({ media: "print" });
    const bounds = await page.locator("#print-sheet img").first().boundingBox();
    assert.equal(Math.round(bounds.width), 120);
    assert.equal(Math.round(bounds.height), 120);
    await page.emulateMedia({ media: "screen" });
    await page.goto(`${origin}/s/${labels[1].code}`, {
      waitUntil: "networkidle",
    });
    await page.locator("#label-workspace").waitFor();
    assert.equal(
      await page.locator('[name="variant"][value="player"]').isDisabled(),
      true,
    );
    assert.equal(
      await page.locator('[name="variant"][value="team"]').isDisabled(),
      true,
    );
    await page.locator("#label-person").selectOption(profile.discord_id);
    await page.locator('#label-person-form [name="label"]').fill("Right skate");
    await page.getByRole("button", { name: "Assign label" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Label assigned." })
      .waitFor();
    assert.equal(writes.at(-1).action, "label-assign");
    await page.goto(
      `${origin}/labels?guild=${guildId}&code=${labels[0].code}`,
      { waitUntil: "networkidle" },
    );
    await page.locator("#label-workspace").waitFor();
    await page.locator(".label-option img").last().waitFor();
    assert.equal(await page.locator(".label-option img").count(), 3);
    assert.equal(await page.locator("#status.error:visible").count(), 0);
    await page.screenshot({
      path: `${output}/${device}-label-designs.png`,
      fullPage: true,
    });
    await page.goto(`${origin}/s/${labels[0].code}`, {
      waitUntil: "networkidle",
    });
    await page.locator("#sharpen-view").waitFor();
    assert.equal(
      await page.locator("#quick-hollow").inputValue(),
      "radius-5_8",
    );
    assert.equal(
      await page.locator('[name="cyclesPerBlade"]').last().inputValue(),
      "10",
    );
    await page.locator("#quick-hollow").selectOption("fire-1_2");
    const before = writes.length;
    await page.getByRole("button", { name: "Complete reservation" }).click();
    await page.locator("#hollow-warning").waitFor();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(writes.length, before);
    await page.getByRole("button", { name: "Complete reservation" }).click();
    await page.getByRole("button", { name: "Confirm 10 passes" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Reservation completed." })
      .waitFor();
    assert.equal(writes.at(-1).hollow, "fire-1_2");
    assert.equal(writes.at(-1).cyclesPerBlade, 10);
    assert.equal(writes.at(-1).hollowChangeConfirmed, true);
    await page.screenshot({
      path: `${output}/${device}-sharpen.png`,
      fullPage: true,
    });
    // Scan the actual generated sticker through the upload decoder, not a mocked barcode API.
    await page.goto(`${origin}/scan?guild=${guildId}`, {
      waitUntil: "networkidle",
    });
    await page
      .locator("#scan-image")
      .setInputFiles(`${output}/label-compact-1.25.png`);
    await page.locator("#sharpen-view").waitFor();
    profileFixture = {
      ...profile,
      person: { ...profile.person, name: "", number: "" },
      registered_at: null,
      preferred_hollow: null,
      current_hollow: null,
      team: null,
      team_name: "",
      codes: [],
      reservations: [],
      history: [],
      used_hollows: [],
    };
    await page.goto(`${origin}/profile?guild=${guildId}`, {
      waitUntil: "networkidle",
    });
    await page
      .getByRole("heading", { name: "My Profile", exact: true })
      .waitFor();
    assert.equal(
      (await page.locator("#profile-view").textContent()).includes(
        profile.discord_name,
      ),
      false,
    );
    assert.equal(await page.locator("#edit-profile").getAttribute("open"), "");
    await page.screenshot({
      path: `${output}/${device}-new-profile.png`,
      fullPage: true,
    });
    signedIn = false;
    await page.route(`${origin}/auth/discord**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "Signing in with Discord",
      }),
    );
    await page.goto(`${origin}/profile?guild=${guildId}`);
    await page.waitForURL(`${origin}/auth/discord**`);
    assert.equal(
      new URL(page.url()).searchParams.get("next"),
      `/profile?guild=${guildId}`,
    );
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
