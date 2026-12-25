import { checkMySignIn, mockAccount } from "../my-sign-in-check.mjs";
import { mockPlayer, playerUrl } from "./fixture.mjs";
import { open } from "./profile.mjs";

// The sign-in methods in the Stride app: under Settings with Teams on, and at the side of My profile without.
export default async function ({ browser, origin }) {
  const { page, context } = await open(browser, origin, 1440, "skater");
  // The side is a sheet on a narrow screen; it is measured at rest.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const account = await mockAccount(page, origin);
  await checkMySignIn(page, account, {
    surface: "stride",
    open: async () => {
      await page.goto(`${playerUrl(origin, "/settings")}&tab=account`, {
        waitUntil: "domcontentloaded",
      });
    },
  });
  await context.close();

  const personal = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    // The account side is a sheet on a narrow screen; it is measured at rest.
    reducedMotion: "reduce",
  });
  const bare = await personal.newPage();
  await mockPlayer(bare, origin, { enabledModules: ["sharpening"] });
  const bareAccount = await mockAccount(bare, origin);
  bare.on("pageerror", (error) => errors.push(error.message));
  await checkMySignIn(bare, bareAccount, {
    surface: "stride-no-teams",
    open: async () => {
      await bare.goto(`${playerUrl(origin, "/me")}&side=account`, {
        waitUntil: "domcontentloaded",
      });
    },
  });
  await personal.close();
  if (errors.length) throw new Error(errors.join("\n"));
}
