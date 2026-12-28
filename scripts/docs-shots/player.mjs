import { appSwitch } from "../account-controls.mjs";
import { playerUrl } from "../player-checks/fixture.mjs";
import { offer } from "../tours/harness.mjs";
import { origin } from "./common.mjs";
import { button, dialog, focus, notice, scene } from "./player-club.mjs";

const sheet = { selector: "[role=dialog]", pad: 0 };

// The trip and phone tasks sit behind Settings, Trips and alarms.
async function trips(page) {
  await page.getByText("Trips and alarms").click();
  await page.getByText("Trip settings").waitFor();
}
// Every phone setting of Stride is a group on the Trip settings place.
async function tripSettings(page) {
  await page.goto(playerUrl(origin, "/settings"));
  await trips(page);
  await row(page, "Trip settings").click();
  await page.getByRole("heading", { name: "Travel times" }).waitFor();
}
const group = (label) => ({
  selector: `section:has([aria-label="${label}"])`,
  pad: 0,
});
// A group low on the page is brought on screen first, or the picture is cut.
const center = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
const row = (page, name) =>
  page
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .or(page.getByRole("link", { name: new RegExp(`^${name}`) }))
    .last();

// End at a complete section when the next row runs beyond the screen.
async function through(page, selector, pad = 10) {
  const { width, height } = page.viewportSize();
  const block = page.locator(selector).first();
  await block.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const bounds = await block.boundingBox();
  return {
    clip: {
      x: 0,
      y: 0,
      width,
      height: Math.min(height, Math.ceil(bounds.y + bounds.height) + pad),
    },
  };
}

export async function run(browser, kinds) {
  for (const kind of kinds) {
    const open = (names, path, options, visit) =>
      scene(browser, kind, names, path, options, visit);
    const home = kind === "phone" ? "next-game" : "home";
    if (kind === "phone")
      await open(
        ["tour-entry", "tour-picker", "tour-invite", "tour-reminders"],
        "/profile",
        { tours: ["strideJoin", "strideMessages", "strideIce", "strideSlot"] },
        async (page, shot) => {
          const invitation = offer(page);
          await button(invitation, "Start tour").waitFor();
          await shot("tour-invite");
          await button(invitation, "Not now").click();
          await invitation.waitFor({ state: "detached" });
          await appSwitch(page).click();
          const switcher = page.getByRole("dialog", { name: "Switch apps" });
          await button(switcher, "Guides and tours").waitFor();
          await shot("tour-entry", {
            selector: 'dialog[aria-label="Switch apps"]',
            pad: 0,
          });
          await button(switcher, "Guides and tours").click();
          const picker = page.locator(".tour-guides");
          await picker.waitFor();
          await button(picker, "Set reminders").waitFor();
          await shot("tour-picker", {
            selector: ".tour-guides",
            pad: 0,
          });
          await button(picker, "Set reminders").click();
          await page
            .locator('.coach[data-anchor="player-settings-link"]')
            .waitFor();
          await shot("tour-reminders");
        },
      );
    await open([home], "", {}, async (page, shot) => {
      await page.locator(".stride-next__time").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await shot(home);
    });
    await open(
      [
        "game",
        ...(kind === "phone"
          ? ["game-opponent", "lineup", "note", "late"]
          : []),
      ],
      "/games/o3",
      {},
      async (page, shot) => {
        const row = (name) => page.getByRole("button", { name }).first();
        const load = async () => {
          await page.goto(playerUrl(origin, "/games/o3"));
          await button(page, "Running late").waitFor();
        };
        await button(page, "Running late").waitFor();
        await shot("game");
        if (kind !== "phone") return;
        await button(page, "Running late").click();
        await button(page, "On time").waitFor();
        await shot("late");
        await load();
        await button(page, "Add note").click();
        await dialog(page)
          .getByRole("switch", { name: "Leaves early" })
          .click();
        await dialog(page)
          .getByRole("textbox")
          .fill("Leaving after the second period.");
        await shot("note");
        await load();
        await row(/Line 1, center/).click();
        await page.getByText("Pair 1", { exact: true }).waitFor();
        // Down to the line switch: the list below cuts surnames at this width.
        const line = page.getByText("Line 2", { exact: true }).first();
        const { y, height } = await line.boundingBox();
        await shot("lineup", {
          clip: { x: 0, y: 0, width: 390, height: Math.ceil(y + height) + 24 },
        });
        await load();
        await row(/Their top scorer/).click();
        await page.getByText("8 goals in 9 games").waitFor();
        await shot("game-opponent");
      },
    );
    await open(
      ["calendar", ...(kind === "phone" ? ["calendar-filter", "ice"] : [])],
      "/schedule",
      {},
      async (page, shot) => {
        await page.getByText("Post-game drinks").first().waitFor();
        await shot("calendar");
        if (kind !== "phone") return;
        await page
          .getByRole("radiogroup", { name: "Show" })
          .getByRole("radio", { name: "All events" })
          .check({ force: true });
        await page.getByRole("button", { name: /^Filter/ }).click();
        const filter = dialog(page);
        // Every kind starts chosen: leave team events and drop-in.
        const what = filter.getByRole("group", { name: "What" }).first();
        const others = what
          .locator("[aria-pressed=true]")
          .filter({ hasNotText: /Team events|Drop-in/ });
        await others.first().waitFor();
        while (await others.count()) await others.first().click();
        await shot("calendar-filter");
        await button(filter, /^Show \d+/).click();
        await filter.waitFor({ state: "hidden" });
        await page.getByText("Drop-in").first().click();
        await page.getByText("4 skater spots left").first().waitFor();
        await shot("ice");
      },
    );
    if (kind !== "phone") continue;
    await open(
      ["game-map"],
      "/schedule",
      { room: true },
      async (page, shot) => {
        await page
          .getByRole("button", { name: /^vs Northshore \S+ In\b/ })
          .click();
        await page.getByRole("link", { name: /^Iceplex,? Rink 2$/ }).click();
        await button(page, "Update room").waitFor();
        await page.waitForTimeout(600);
        await shot("game-map");
      },
    );
    await open(
      [
        "device-calendar",
        "device-choices",
        "device-alerts",
        "device-trip",
        "device-times",
        "device-options",
      ],
      "/settings",
      { trips: true },
      async (page, shot) => {
        const modal = dialog(page);
        const enable = (name) =>
          page.getByRole("switch", { name, exact: true }).click();
        await tripSettings(page);
        await enable("Keep my calendar up to date");
        await row(page, "What goes in").click();
        await enable("Block travel and changing as busy");
        await modal.locator('dl[aria-label="Busy blocks"]').waitFor();
        // As tall as the whole sheet, so that no row ends under Save.
        const view = page.viewportSize();
        await page.setViewportSize({ width: view.width, height: 1200 });
        await shot("device-choices", sheet);
        await page.setViewportSize(view);
        await button(modal, "Save choices").click();
        await modal.waitFor({ state: "detached" });
        await enable("Check my private calendar");
        await page.getByText(/^(Calendar conflict|No conflict)$/).waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await center(page, '[aria-label="Calendar"]');
        await shot("device-calendar", group("Calendar"));
        await enable("Trip alerts");
        await enable("Duties in Reminders");
        await center(page, '[aria-label="Alerts"]');
        await shot("device-alerts", group("Alerts"));
        await enable("Update in the background");
        await enable("Find rinks and rules in phone search");
        await center(page, '[aria-label="On this phone"]');
        await shot("device-options", group("On this phone"));
        await page
          .locator('[aria-label="Travel times"]')
          .first()
          .evaluate((el) => el.scrollIntoView());
        await shot("device-times", {
          selector: '[aria-label="Travel times"]',
          pad: 0,
        });
        await page.goto(playerUrl(origin, "/settings"));
        await trips(page);
        await row(page, "Upcoming trips").click();
        await page.getByRole("button", { name: "Drive time" }).waitFor();
        await shot("device-trip");
      },
    );
    await open(
      ["reply-confirm", "reply-conflict"],
      "/settings",
      { trips: "reminder" },
      async (page, shot, replyLink) => {
        await trips(page);
        await row(page, "Trip settings").click();
        await page
          .getByRole("switch", { name: "Check my private calendar" })
          .click();
        await page.getByText("Calendar conflict", { exact: true }).waitFor();
        await page.goto(replyLink, { waitUntil: "domcontentloaded" });
        await page
          .getByText("Your calendar is busy during this trip.", { exact: true })
          .waitFor();
        await button(page, "Confirm In").waitFor();
        // The question stands among the facts of the game, from the moved time to its two answers.
        const top = await page.getByText(/^The time moved/).boundingBox();
        const end = await button(page, "Confirm In").boundingBox();
        await shot("reply-confirm", {
          clip: {
            x: 0,
            y: top.y - 4,
            width: 390,
            height: Math.ceil(end.y + end.height - top.y) + 20,
          },
        });
        await button(page, "Confirm In").click();
        await button(page, "Reply In").waitFor();
        await shot("reply-conflict", {
          selector: "[role=alertdialog], [role=dialog]",
          pad: 0,
        });
        await button(page, "Cancel").click();
      },
    );
    await open(
      ["kit-bag", "kit-rink"],
      "/settings",
      { trips: "game" },
      async (page, shot) => {
        await trips(page);
        await row(page, "Bag and rink tags").click();
        await dialog(page)
          .getByRole("link", { name: "Open checklist" })
          .click();
        await button(page, "Dark jersey").click();
        await button(page, "Skates").click();
        const selector = ".device-bag";
        await focus(page, selector);
        await shot("kit-bag", { selector });
        await page
          .getByRole("link", { name: "At the rink" })
          .or(button(page, "At the rink"))
          .first()
          .click();
        await page.getByText("Line 1, center", { exact: true }).waitFor();
        await focus(page, selector);
        await shot("kit-rink", { selector });
      },
    );
    await open(
      ["trip-drive", "trip-ice"],
      "/settings",
      { trips: true },
      async (page, shot) => {
        await trips(page);
        await row(page, "Drive estimate").click();
        await button(dialog(page), "Estimate drive from here").click();
        await button(dialog(page), "Use for this trip").waitFor();
        await shot("trip-drive", sheet);
        await page.keyboard.press("Escape");
        await dialog(page).waitFor({ state: "detached" });
        await page
          .getByRole("navigation", { name: "Places" })
          .getByRole("link", { name: "Calendar" })
          .click();
        await page
          .getByRole("radio", { name: "Find ice" })
          .check({ force: true });
        await page
          .getByRole("button", { name: /^Drop-in/ })
          .first()
          .click();
        await page
          .getByText(/Home\s*7:05/)
          .first()
          .waitFor();
        await shot("trip-ice");
      },
    );
    await open(
      ["announcement"],
      "/games/o3",
      { unread: true },
      async (page, shot) => {
        await page
          .getByRole("button", { name: "Details, new announcement" })
          .click();
        await page.getByText(notice.text).first().waitFor();
        await shot("announcement");
      },
    );
    await open(["games", "skip", "moved"], "/games", {}, async (page, shot) => {
      await button(page, "Skip games").waitFor();
      await shot(
        "games",
        await through(page, ".player-games__list > li:nth-child(2)", 1),
      );
      const selector = '.player-games__list > li:has-text("Wolves")';
      await focus(page, selector);
      await shot("moved", { selector, pad: 8 });
      await button(page, "Skip games").click();
      const modal = dialog(page);
      await modal.getByLabel("From", { exact: true }).fill("2026-12-17");
      await modal.getByLabel("To", { exact: true }).fill("2026-12-23");
      await modal.getByRole("checkbox", { name: /practice/i }).uncheck();
      await shot("skip", sheet);
      await button(modal, "Skip 2 games").waitFor();
    });
    await open(
      ["final"],
      "/games/o3",
      { finished: true },
      async (page, shot) => {
        await page.getByText("Ice Owls").first().waitFor();
        await shot("final");
      },
    );
    await open(
      ["event"],
      "/schedule",
      { finished: true },
      async (page, shot) => {
        await page.getByText("Post-game drinks").first().click();
        await button(page, "Maybe").waitFor();
        await shot("event");
      },
    );
    await open(
      ["sub", "subbing"],
      "/games/o3",
      { sub: true, travel: true },
      async (page, shot) => {
        await button(page, "Can’t play").waitFor();
        await shot("sub");
        await button(page, "I’m in").click();
        await button(page, "I’m in").waitFor({ state: "detached" });
        await page.locator(".toast").waitFor({ state: "detached" });
        await shot("subbing");
      },
    );
    await open(["request"], "/sharpening", {}, async (page, shot) => {
      await button(page, "Request hollow").click();
      await page.getByText("Sharpeners see your note.").waitFor();
      await page
        .getByRole("textbox")
        .fill("Could we get this cut for Sunday practice?");
      await shot("request");
    });
    await open(
      ["skate-log", "skate-cut"],
      "/sharpening",
      {},
      async (page, shot) => {
        const modal = dialog(page);
        await button(page, "Add pair").click();
        await modal.getByLabel("Name", { exact: true }).fill("Home ice");
        await button(modal, "Add pair").click();
        await modal.waitFor({ state: "detached" });
        await button(page, "Log a skate").click();
        await modal.getByLabel("Date", { exact: true }).fill("2026-12-14");
        await button(modal, "Log a skate").click();
        await page.getByText("1 of 6 skates").first().waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        const selector = ".stride-skates__pairs";
        await focus(page, selector);
        await shot("skate-log", { selector, pad: 16 });
        await button(page, "Link sharpening").click();
        await modal.getByRole("button", { name: /1\/2/ }).click();
        await shot("skate-cut", sheet);
        await button(modal, "Link sharpening").click();
        await modal.waitFor({ state: "detached" });
      },
    );
    await open(
      ["reserve", "sharpening", "slot", "change", "arrival"],
      "/sharpening",
      { travel: true },
      async (page, shot) => {
        await button(page, "Reserve a slot").click();
        await button(page, "Go back").waitFor();
        await shot("reserve");
        await button(page, "Reserve").last().click();
        await button(page, "Change hollow").waitFor();
        await page.locator(".toast").waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await shot("sharpening");
        const booked = ".stride-skates__deck.is-booked";
        await shot("slot", { selector: booked });
        await button(page, "Change hollow").click();
        await page
          .getByRole("radio", { name: /5\/8/ })
          .or(button(page, /^5\/8/))
          .first()
          .click();
        await button(page, /^Save 5\/8/).waitFor();
        await page.waitForTimeout(900);
        await shot("change");
        await button(page, /^Save 5\/8/).click();
        await button(page, "Change hollow").waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await page.waitForTimeout(900);
        await shot("arrival", { selector: booked });
      },
    );
  }
}
