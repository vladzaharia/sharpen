import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const origin = process.env.SHARPEN_PREVIEW_URL || "https://sharpen.vlad.gg";
const output = path.join(root, "assets/activity/preview.mp4");
const scratch = await mkdtemp(
  path.join(os.tmpdir(), "sharpen-activity-preview-"),
);
const fixture = JSON.parse(
  await readFile(path.join(root, "test/fixtures/dashboard.json"), "utf8"),
);
fixture.actor.name = "Sharpener";
for (const [index, person] of fixture.people.entries())
  person.name = `Skater ${index + 1}`;
for (const session of fixture.sessions)
  for (const booking of session.reservations)
    booking.name = `Skater ${booking.slot + 1}`;
fixture.sessions[0].description = "Team game";
fixture.sessions[0].reservations[0].hollow_id = "radius-1_2";
fixture.sessions[0].reservations = fixture.sessions[0].reservations.slice(0, 2);
fixture.sessions = fixture.sessions.slice(0, 1);
const errors = [];
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 576 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  // Every API request is intercepted. No sign-in, real team data, or production writes.
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === "/api/servers")
      return route.fulfill({
        json: { servers: [{ id: "100000000000000002", name: "Hockey team" }] },
      });
    if (pathname === "/api/dashboard") return route.fulfill({ json: fixture });
    if (pathname === "/api/action") {
      const input = request.postDataJSON();
      assert.equal(input.action, "complete");
      const booking = fixture.sessions[0].reservations[0];
      Object.assign(booking, {
        completed_at: Date.now(),
        actual_hollow_id: input.actualHollow,
        actual_pairs: input.pairs,
        actual_cycles_per_blade: input.cyclesPerBlade,
        outcome: "sharpened",
      });
      const ring = fixture.hollows.find(
        (hollow) => hollow.id === input.actualHollow,
      );
      ring.cycles_used += input.pairs * input.cyclesPerBlade * 2;
      fixture.stats.completed++;
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({
      status: 403,
      json: { error: "Demo capture blocks this API." },
    });
  });
  const response = await page.goto(origin, { waitUntil: "networkidle" });
  assert.equal(response.status(), 200);
  await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  await page.getByRole("button", { name: "Sessions", exact: true }).click();
  await page.locator("#sessions-table summary").first().click();
  await page
    .locator("#sessions-table .table-wrapper")
    .screenshot({ path: path.join(scratch, "sessions.png") });
  await page
    .getByRole("button", { name: "Confirm sharpening", exact: true })
    .first()
    .click();
  await page.locator("#completion-hollow").selectOption("fire-3_8");
  await page.locator("#completion-cycles").fill("10");
  await page
    .locator("#completion-dialog")
    .screenshot({ path: path.join(scratch, "confirmation.png") });
  await page.locator("#completion-form button[type=submit]").click();
  const change = page.locator("#hollow-change-dialog");
  if (await change.isVisible())
    await change
      .getByRole("button", { name: "Confirm 10 passes", exact: true })
      .click();
  await page
    .getByRole("status")
    .filter({ hasText: "Sharpening confirmed." })
    .waitFor();
  await page.getByRole("button", { name: "Hollows", exact: true }).click();
  await page.locator("#current-rings img").evaluateAll(async (images) => {
    await Promise.all(images.map((image) => image.decode()));
  });
  await page
    .locator("#current-rings article")
    .filter({ hasText: '3/8" FIRE' })
    .screenshot({ path: path.join(scratch, "hollows.png") });
  assert.deepEqual(errors, []);
  await context.close();

  const cover = path.join(root, "assets/activity/cover.png");
  const scenes = [
    cover,
    path.join(scratch, "sessions.png"),
    path.join(scratch, "confirmation.png"),
    path.join(scratch, "hollows.png"),
    cover,
  ];
  const durations = [1.2, 2.6, 2.6, 2.6, 1.8];
  const inputs = scenes.flatMap((scene, index) => [
    "-loop",
    "1",
    "-framerate",
    "24",
    "-t",
    String(durations[index]),
    "-i",
    scene,
  ]);
  const filters = scenes.map(
    (_, index) =>
      `[${index}:v]scale=640:360:force_original_aspect_ratio=decrease:flags=lanczos,pad=640:360:(ow-iw)/2:(oh-ih)/2:color=0x0b1118,setsar=1,format=yuv420p,settb=AVTB[v${index}]`,
  );
  filters.push(
    "[v0][v1]xfade=transition=fade:duration=0.2:offset=1.0[x1]",
    "[x1][v2]xfade=transition=fade:duration=0.2:offset=3.4[x2]",
    "[x2][v3]xfade=transition=fade:duration=0.2:offset=5.8[x3]",
    "[x3][v4]xfade=transition=fade:duration=0.2:offset=8.2[video]",
  );
  const common = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    ...inputs,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[video]",
    "-an",
    "-frames:v",
    "239",
    "-r",
    "24",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-pix_fmt",
    "yuv420p",
    "-profile:v",
    "main",
    "-b:v",
    "320k",
    "-passlogfile",
    path.join(scratch, "encode"),
  ];
  execFileSync("ffmpeg", [...common, "-pass", "1", "-f", "null", os.devNull]);
  execFileSync("ffmpeg", [
    ...common,
    "-pass",
    "2",
    "-movflags",
    "+faststart",
    output,
  ]);
  const details = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name,width,height,pix_fmt:format=duration,size",
        "-of",
        "json",
        output,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(details.streams.length, 1);
  assert.equal(details.streams[0].codec_name, "h264");
  assert.equal(details.streams[0].width, 640);
  assert.equal(details.streams[0].height, 360);
  assert.ok(
    Number(details.format.duration) > 9.9 &&
      Number(details.format.duration) < 10,
  );
  assert.ok(
    (await stat(output)).size < 500000,
    "Preview must fit Discord's 0.5 MB limit",
  );
  if (process.env.SHARPEN_ART_REVIEW_DIR) {
    await mkdir(process.env.SHARPEN_ART_REVIEW_DIR, { recursive: true });
    for (const name of ["sessions", "confirmation", "hollows"])
      await copyFile(
        path.join(scratch, `${name}.png`),
        path.join(process.env.SHARPEN_ART_REVIEW_DIR, `${name}.png`),
      );
  }
  console.log(
    `Created ${output}: 640×360, ${details.format.duration} seconds, ${details.format.size} bytes`,
  );
} finally {
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
}
