import { DELETE_ACCOUNT } from "../../src/core/app-head.ts";
import { playerPaths } from "../../src/core/player-paths.ts";
import { publicUrl } from "../../src/hosts.ts";
import { signInPage } from "../../src/web-routes.ts";
import { accountPanel, accountTrigger } from "../account-controls.mjs";
import { people } from "./cast.mjs";
import { capture, origin, wanted } from "./common.mjs";
import { button, scene } from "./player-club.mjs";

const address = "hollander@example.com";

// Exercise the real sign-in form. Render its next step here so no email goes out.
async function signIn(fresh) {
  if (!["email", "code"].some((step) => wanted(`start-sign-in-${step}-phone`)))
    return;
  const { context, page } = await fresh();
  const next = playerPaths.home;
  const response = await page.goto(
    `${origin}/signin?next=${encodeURIComponent(next)}`,
  );
  await page.route(`${origin}/signin`, async (route) => {
    const code = signInPage(next, undefined, origin, undefined, {
      kind: "code",
      address,
      request: "example-request",
    });
    await route.fulfill({ response, body: await code.text() });
  });
  const form = { selector: "main", pad: 0 };
  await page.getByLabel("Email", { exact: true }).fill(address);
  await capture(page, "start-sign-in-email-phone", form);
  await button(page, "Continue").click();
  await page.getByLabel("Code", { exact: true }).waitFor();
  await capture(page, "start-sign-in-code-phone", form);
  await context.close();
}

export async function accountReads(page) {
  await page.route(`${origin}/api/account/methods`, (route) =>
    route.fulfill({
      json: {
        csrf: "fixture-csrf",
        canChange: true,
        methods: [
          {
            id: "discord",
            label: "Discord",
            identity: "Hollander",
            removable: false,
            action: null,
          },
          { id: "email", label: "Email", removable: true, action: "add" },
        ],
      },
    }),
  );
  await page.route(`${origin}/api/account/email`, (route) =>
    route.fulfill({ json: { request: "example-request" } }),
  );
  await page.route(`${origin}/api/people/blocks**`, (route) =>
    route.fulfill({
      json: {
        players: people
          .filter(({ name }) => name !== "Hollander" && name !== "Dunlop")
          .slice(0, 4)
          .map(({ id, name, number }) => ({ personId: id, name, number })),
        blocked: [
          {
            id: "block-1",
            name: "Dunlop",
            personId: "p2",
            number: "7",
            at: Date.UTC(2026, 11, 2) / 1000,
          },
        ],
      },
    }),
  );
}

export async function accountShots(browser, fresh) {
  await signIn(fresh);
  if (wanted("start-check-request-phone")) {
    // The status form works after sign-out. Open it without submitting anything.
    const { context, page } = await fresh();
    await page.goto(new URL(publicUrl(DELETE_ACCOUNT, origin), origin).href);
    await page.getByText("Check a request", { exact: true }).click();
    await page.getByLabel("Confirmation code").waitFor();
    await page.locator(".request-check").scrollIntoViewIfNeeded();
    await capture(page, "start-check-request-phone", {
      selector: ".request-check",
      pad: 8,
    });
    await context.close();
  }
  await scene(
    browser,
    "phone",
    [
      "methods",
      "add-email",
      "account-actions",
      "blocked",
      "app-icon",
      "team-icon",
    ],
    "/settings",
    { prefix: "start", trips: true, beforeOpen: accountReads },
    async (page, shot) => {
      await page.getByRole("link", { name: "Account", exact: true }).waitFor();
      // A new edition is announced in a dialog of its own, over the page.
      const unlocked = page.getByRole("dialog", { name: / icon unlocked$/ });
      if (await unlocked.isVisible())
        await unlocked.getByRole("button", { name: "Dismiss" }).click();
      await button(page, "Close").click();
      const card = accountPanel(page);
      await accountTrigger(page).click();
      await button(card, "Theme").click();
      const choice = (name) => card.getByRole("radio", { name, exact: true });
      await choice("Team light").locator("..").click();
      await choice("App icon").check();
      await choice("Cut Steel").check();
      const theme = { selector: "[role=dialog] section[aria-label=Theme]" };
      // The jersey stays on top while the sheet scrolls: it must not lie over the choices.
      const stuck = (visibility) =>
        page.evaluate((value) => {
          for (const node of document.querySelectorAll("[role=dialog] *"))
            if (getComputedStyle(node).position === "sticky")
              node.style.visibility = value;
        }, visibility);
      await stuck("hidden");
      await shot("app-icon", theme);
      await choice("Team dark").locator("..").click();
      await shot("team-icon", theme);
      await stuck("");
      await button(card, "Undo").click();
      await button(card, "Undo").waitFor({ state: "hidden" });
      await button(card, "Back to My account").click();
      await card.getByRole("link", { name: "Account", exact: true }).click();
      const methods = page.locator(".staff-section:has(.my-methods)");
      await methods.scrollIntoViewIfNeeded();
      await shot("methods", { selector: ".staff-section:has(.my-methods)" });
      await button(page, "Add email").click();
      const dialog = page.getByRole("dialog", { name: "Add email" });
      await dialog.getByLabel("Email", { exact: true }).fill(address);
      await button(dialog, "Send code").click();
      await button(dialog, "Send again").waitFor();
      const modal = { selector: "[role=dialog]", pad: 0 };
      await dialog.getByLabel("Code", { exact: true }).fill("48291537");
      await dialog.getByLabel("Code", { exact: true }).blur();
      await shot("add-email", modal);
      await button(dialog, "Close").click();
      await button(page, "Discard").click();
      await dialog.waitFor({ state: "hidden" });
      const account = page.locator(".account-settings");
      await account.scrollIntoViewIfNeeded();
      await shot("account-actions", { selector: ".account-settings" });
      await page
        .getByRole("dialog", { name: "Account" })
        .getByRole("button", { name: "Close" })
        .click();
      await accountTrigger(page).click();
      await card.getByRole("link", { name: "Settings", exact: true }).click();
      await page.getByRole("link", { name: /^Blocked people/ }).click();
      await button(page, "Unblock Dunlop").waitFor();
      await shot("blocked", { selector: ".shell-block" });
    },
  );
}
