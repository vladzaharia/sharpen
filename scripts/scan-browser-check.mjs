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
  await page.route(`${origin}/api/servers`, (route) =>
    route.fulfill({
      json: { servers: [{ id: guild, name: "North Shore", ...sharpener }] },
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
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
