import { expect, it } from "vitest";
import { appDocument } from "../src/app-install";
import type { Env } from "../src/env";

it("sends the app's page with the name of the place in its banner", async () => {
  const env = {
    ASSETS: {
      fetch: async () =>
        new Response('<span class="pending__name" data-run="4"></span>'),
    },
  } as unknown as Env;
  const page = await appDocument(
    env,
    new Request("https://stride.sharpen.here/apps/player/schedule?kit=bag"),
    "player",
  );
  expect(await page.text()).toMatch(
    /<span class="pending__name" data-run="\d">Pack my bag<\/span>/,
  );
  const home = await appDocument(
    env,
    new Request("https://sharpen.here/apps?from=app&side=profile"),
    "launcher",
  );
  expect(await home.text()).toMatch(/ data-beside(="")?>My apps<\/span>/);
});
