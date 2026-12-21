import { dismissals, gameNotice } from "../game-notice-check.mjs";
import { offer } from "../tours/harness.mjs";
import { agendaShot, guildId, origin, wanted } from "./common.mjs";
import { button, dialog, focus, notice, scene } from "./player-club.mjs";

const sheet = { selector: "[role=dialog]", pad: 0 };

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
          await page.locator(".app-switcher .app-wordmark").click();
          const switcher = page.getByRole("dialog", { name: "Switch apps" });
          await button(switcher, "Tours").waitFor();
          await shot("tour-entry", {
            selector: 'dialog[aria-label="Switch apps"]',
            pad: 0,
          });
          await button(switcher, "Tours").click();
          const picker = page.getByRole("dialog", {
            name: "Tours",
            exact: true,
          });
          await button(picker, "Set reminders").waitFor();
          await shot("tour-picker", {
            selector: "dialog.choice-dialog[open]:has(.tour-list)",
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
      await page.getByRole("link", { name: "Game details" }).waitFor();
      await page.getByText("Post-game drinks", { exact: true }).waitFor();
      await shot(
        home,
        kind === "desktop"
          ? await through(page, ".player-home__stream li")
          : await through(page, ".game-announcements"),
      );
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
        if (kind === "phone")
          await page.setViewportSize({ width: 390, height: 906 });
        await button(page, "Full lineup").waitFor();
        await page.locator(".game-announcement").waitFor();
        await shot(
          "game",
          kind === "desktop" ? await through(page, ".pgame-published") : {},
        );
        if (kind !== "phone") return;
        await button(page, "Running late").click();
        await button(dialog(page), "10 minutes late").waitFor();
        await shot("late", sheet);
        await page.keyboard.press("Escape");
        await dialog(page).waitFor({ state: "detached" });
        await button(page, "Add note").click();
        await dialog(page).getByRole("combobox", { name: "Timing" }).click();
        await page
          .getByRole("option", { name: "Leaves early", exact: true })
          .click();
        await dialog(page)
          .getByRole("textbox")
          .fill("Leaving after the second period.");
        await shot("note", sheet);
        await page.keyboard.press("Escape");
        await focus(page, ".pgame-published");
        await shot("lineup", { selector: ".pgame-published" });
        await focus(page, ".pgame-opponent");
        await shot("game-opponent", { selector: ".pgame-opponent" });
      },
    );
    await open(
      [
        "calendar",
        ...(kind === "phone" ? ["calendar-filter", "ice", "game-map"] : []),
      ],
      "/schedule",
      {},
      async (page, shot) => {
        await page.locator(".calendar-events[aria-busy=false]").waitFor();
        await page.getByText("Post-game drinks", { exact: true }).waitFor();
        await agendaShot(page, kind, shot);
        if (kind !== "phone") return;
        if (wanted("player-game-map-phone")) {
          await page
            .locator('[data-calendar-key="game-o3"] .calendar-action > button')
            .click();
          await dialog(page)
            .locator('[data-place="l7"][aria-pressed=true]')
            .waitFor();
          await shot("game-map", sheet);
          await page.keyboard.press("Escape");
          await dialog(page).waitFor({ state: "hidden" });
        }
        await button(page, "All events").click();
        await page.locator(".calendar-filter").click();
        const filter = dialog(page);
        await filter.locator("[data-group=types]").click();
        await filter.getByLabel("Team events", { exact: true }).check();
        await filter.getByLabel("Drop-In", { exact: true }).check();
        await shot("calendar-filter", sheet);
        await button(filter, "Done").click();
        await button(filter, "Apply").click();
        await filter.waitFor({ state: "hidden" });
        const drop = page
          .locator(".calendar-row")
          .filter({ hasText: "Drop-In" })
          .first();
        await drop.getByRole("button", { name: /^Choose/ }).click();
        const picker = dialog(page);
        await button(picker, "Goalie").waitFor();
        await picker.locator('[data-place="r2"][data-sheet]').waitFor();
        await shot("ice", sheet);
      },
    );
    if (kind !== "phone") continue;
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
        const setting = async (name) => {
          if (await modal.count()) {
            await page.keyboard.press("Escape");
            await modal.waitFor({ state: "detached" });
          }
          await button(page, name).click();
          await page.getByRole("dialog", { name, exact: true }).waitFor();
        };
        const enable = (name) =>
          modal.getByRole("switch", { name, exact: true }).click();
        await setting("Calendar sync");
        await button(modal, "Calendar choices").click();
        await enable("Block travel and changing as busy");
        await modal.locator('dl[aria-label="Busy blocks"]').waitFor();
        await shot("device-choices", sheet);
        await button(modal, "Save calendar choices").click();
        await enable("Keep my calendar updated");
        await enable("Check private calendar conflicts");
        await modal.getByText(/^Calendar conflict/).waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await shot("device-calendar", sheet);
        await setting("Notifications");
        await enable("Trip alerts");
        await enable("Add my duties to Reminders");
        await shot("device-alerts", sheet);
        await setting("Phone features");
        await enable("Refresh in the background");
        await enable("Search for rinks and rules");
        await shot("device-options", sheet);
        await setting("Upcoming trips");
        await modal
          .getByRole("term")
          .filter({ hasText: /^Leave$/ })
          .waitFor();
        await shot("device-trip", sheet);
        await setting("Travel times");
        await button(modal, "Save times").waitFor();
        await shot("device-times", sheet);
      },
    );
    await open(
      ["reply-confirm", "reply-conflict"],
      "/settings",
      { trips: "reminder" },
      async (page, shot, replyLink) => {
        await button(page, "Calendar sync").click();
        await dialog(page)
          .getByRole("switch", { name: "Check private calendar conflicts" })
          .click();
        await dialog(page)
          .getByText(/^Calendar conflict/)
          .waitFor();
        await page.goto(replyLink, { waitUntil: "domcontentloaded" });
        await page
          .getByText("Your calendar is busy during this trip.", { exact: true })
          .waitFor();
        await button(page, "Confirm In").waitFor();
        await shot("reply-confirm", {
          selector: ".pgame-mine > .stack",
          pad: 8,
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
        await button(page, "Bag and rink tags").click();
        await dialog(page)
          .getByRole("link", { name: "Open checklist" })
          .click();
        await page.getByRole("checkbox", { name: "Dark jersey" }).check();
        await page.getByRole("checkbox", { name: "Helmet and gloves" }).check();
        const selector = ".trip-kit";
        await focus(page, selector);
        await shot("kit-bag", { selector });
        await page.getByRole("link", { name: "At the rink" }).click();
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
        await button(page, "Drive estimate").click();
        await button(dialog(page), "Estimate drive from here").click();
        await button(dialog(page), "Use for this trip").waitFor();
        await shot("trip-drive", sheet);
        await page.keyboard.press("Escape");
        await dialog(page).waitFor({ state: "detached" });
        await page
          .locator(".app-nav")
          .getByRole("link", { name: "Calendar" })
          .click();
        await button(page, "Find ice").click();
        await dialog(page).getByRole("radio", { name: "7 days" }).click();
        await dialog(page).locator(".trip-fit").getByText("Goalie").waitFor();
        await shot("trip-ice", { ...sheet, fit: true });
      },
    );
    await open(
      ["announcement"],
      "/games/o3",
      { unread: true },
      async (page, shot) => {
        await dismissals(page, origin, { guildId, csrf: "csrf" });
        const popup = gameNotice(page);
        await popup.shows(notice.text);
        await shot("announcement");
        await Promise.all([
          page.waitForResponse(`${origin}/api/announcements/dismiss*`),
          popup.dismiss.click(),
        ]);
        await popup.region.waitFor({ state: "hidden" });
        await page
          .locator(".game-announcement")
          .getByText(notice.text)
          .waitFor();
      },
    );
    await open(["games", "skip", "moved"], "/games", {}, async (page, shot) => {
      await button(page, "Skip games").waitFor();
      await shot(
        "games",
        await through(page, ".player-games__list > li:nth-child(3)", 1),
      );
      const selector = '.player-games__list > li:has-text("Wolves")';
      await focus(page, selector);
      await shot("moved", { selector, pad: 0 });
      await button(page, "Skip games").click();
      const modal = dialog(page);
      await modal.getByLabel("From", { exact: true }).fill("2026-12-17");
      await modal.getByLabel("To", { exact: true }).fill("2026-12-23");
      await modal.getByRole("checkbox", { name: /practice/i }).uncheck();
      await shot("skip", sheet);
      await button(modal, "Skip games").click();
      await button(page, "Skip 2 games").waitFor();
    });
    await open(
      ["final", "event"],
      "/games/o3",
      { finished: true },
      async (page, shot) => {
        const drinks = page.getByRole("button", { name: /Post-game drinks/ });
        await drinks.waitFor();
        await shot("final", await through(page, ".player-game-events", 12));
        await drinks.click();
        await button(dialog(page), "Maybe").waitFor();
        await shot("event", sheet);
      },
    );
    await open(
      ["sub", "subbing"],
      "/games/o3",
      { sub: true, travel: true },
      async (page, shot) => {
        await button(page, "Can't play").waitFor();
        await shot("sub", await through(page, ".pgame-replies", 20));
        await button(page, "I'm in").click();
        await page.locator(".player-guest").waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await shot("subbing", await through(page, ".pgame-replies", 20));
      },
    );
    await open(["request"], "/sharpening", {}, async (page, shot) => {
      await button(page, "Request hollow").click();
      const modal = dialog(page);
      await modal.getByRole("combobox", { name: "Hollow" }).click();
      await page.getByRole("option", { name: '3/4"' }).click();
      await modal
        .getByRole("textbox")
        .fill("Could we get this cut for Sunday practice?");
      await modal.getByText("Sharpeners see your note.").click();
      await shot("request", sheet);
    });
    await open(
      ["skate-log", "skate-cut"],
      "/sharpening",
      {},
      async (page, shot) => {
        const modal = dialog(page);
        await button(page, "Add pair").click();
        await modal.getByLabel("Pair name on this device").fill("Home ice");
        await modal
          .getByRole("spinbutton", { name: "Outings between sharpenings" })
          .fill("6");
        await button(modal, "Add pair").click();
        await modal.waitFor({ state: "detached" });
        await button(page, "Log a skate").click();
        await modal.getByLabel("Date", { exact: true }).fill("2026-12-12");
        await button(modal, "Log a skate").click();
        await page.getByText("1 of 6 outings", { exact: true }).waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        const selector = ".player-sharp__skates:has(.player-sharp__skate)";
        await focus(page, selector);
        await shot("skate-log", { selector });
        await button(page, "Link sharpening").click();
        await modal
          .getByRole("combobox", { name: "Completed sharpening" })
          .click();
        await page.getByRole("option", { name: /1\/2/ }).click();
        await shot("skate-cut", sheet);
        await button(modal, "Link sharpening").click();
        await page.getByText("0 of 6 outings", { exact: true }).waitFor();
      },
    );
    await open(
      ["reserve", "sharpening", "slot", "change", "arrival"],
      "/sharpening",
      { travel: true },
      async (page, shot) => {
        await button(page, "Reserve").first().click();
        const modal = dialog(page);
        await button(modal, "Confirm reservation").waitFor();
        await shot("reserve", sheet);
        await button(modal, "Confirm reservation").click();
        const next = page.getByRole("region", { name: "My next slot" });
        await button(next, "Change").waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await shot("sharpening");
        await shot("slot", { selector: ".player-sharp__next" });
        await button(next, "Change").click();
        await modal
          .getByRole("combobox", { name: "Hollow", exact: true })
          .click();
        await page.getByRole("option", { name: '5/8"' }).click();
        await modal.locator(".player-sharp__change").waitFor();
        await shot("change", sheet);
        await button(modal, "Save changes").click();
        await next.getByText(/5\/8/).waitFor();
        await page.locator(".toast").waitFor({ state: "detached" });
        await shot("arrival", { selector: ".player-sharp__next" });
      },
    );
  }
}
