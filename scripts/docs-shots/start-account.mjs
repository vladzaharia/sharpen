import { DELETE_ACCOUNT } from "../../src/core/app-head.ts";
import { playerPaths } from "../../src/core/player-paths.ts";
import { publicUrl } from "../../src/hosts.ts";
import { signInPage } from "../../src/web-routes.ts";
import { people } from "./cast.mjs";
import { capture, origin, wanted } from "./common.mjs";
import { button, scene } from "./player-club.mjs";

const address = "kim@example.com";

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
  const form = { selector: ".entry-body", pad: 12 };
  await page.getByLabel("Email", { exact: true }).fill(address);
  await capture(page, "start-sign-in-email-phone", form);
  await button(page, "Continue").click();
  await page.getByLabel("Code", { exact: true }).waitFor();
  await capture(page, "start-sign-in-code-phone", form);
  await context.close();
}

async function beforeOpen(page) {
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
    { prefix: "start", trips: true, beforeOpen },
    async (page, shot) => {
      const methods = page.locator(".staff-section:has(.my-methods)");
      await methods.waitFor();
      // A new edition is announced in a dialog of its own, over the page.
      const unlocked = page.getByRole("dialog", { name: / icon unlocked$/ });
      if (await unlocked.isVisible())
        await unlocked.getByRole("button", { name: "Dismiss" }).click();
      await button(page, "Theme picker").click();
      const picker = page.getByRole("dialog", { name: "Theme picker" });
      const choice = (name) => picker.getByRole("radio", { name, exact: true });
      await choice("Team light").locator("..").click();
      await choice("App icon").check();
      await choice("Cut Steel").check();
      const theme = { selector: "dialog[aria-label='Theme picker']", pad: 0 };
      await shot("app-icon", theme);
      await choice("Team dark").locator("..").click();
      await shot("team-icon", theme);
      await button(picker, "Undo").click();
      await picker.locator(".shell-theme__undo").waitFor({ state: "hidden" });
      await button(picker, "Close").click();
      await picker.waitFor({ state: "hidden" });
      await button(page, "Settings sections").click();
      await page.getByRole("menuitem", { name: "Sign-in methods" }).click();
      await methods.scrollIntoViewIfNeeded();
      await shot("methods", { selector: ".staff-section:has(.my-methods)" });
      await button(page, "Add email").click();
      const dialog = page.getByRole("dialog", { name: "Add email" });
      await dialog.getByLabel("Email", { exact: true }).fill(address);
      await button(dialog, "Send code").click();
      await button(dialog, "Send again").waitFor();
      const modal = { selector: "[role=dialog]", pad: 0 };
      await shot("add-email", modal);
      await button(dialog, "Cancel").click();
      await dialog.waitFor({ state: "hidden" });
      const account = page.locator(".account-settings");
      await account.scrollIntoViewIfNeeded();
      await shot("account-actions", { selector: ".account-settings" });
      await page.getByRole("link", { name: "Blocked people" }).first().click();
      await button(page, "Unblock Dunlop").waitFor();
      await shot("blocked", { selector: ".shell-block" });
    },
  );
}
