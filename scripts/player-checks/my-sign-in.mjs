import { checkMySignIn, mockAccount } from "../my-sign-in-check.mjs";
import { mockPlayer, playerUrl } from "./fixture.mjs";
import { open } from "./profile.mjs";

// My Profile's sign-in methods in the Stride app: the Teams-on profile, and the personal profile without Teams.
export default async function ({ browser, origin }) {
  const { page, context } = await open(browser, origin, 1440, "skater");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const account = await mockAccount(page, origin);
  await checkMySignIn(page, account, {
    surface: "stride",
    open: async () => {
      await page.goto(playerUrl(origin, "/profile"), {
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
