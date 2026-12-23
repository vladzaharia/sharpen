import { mockPlayer, playerUrl } from "./fixture.mjs";

/** On a weak signal one stylesheet may never answer: the page is drawn all the same. */
export default async function weakStyles({ browser, origin }) {
  for (const silent of ["claims.css", "season.css"]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await mockPlayer(page, origin);
    await page.route(`**/${silent.replace(".css", "*.css*")}`, (route) =>
      route.request().resourceType() === "script"
        ? route.fallback()
        : undefined,
    );
    await page.goto(playerUrl(origin, "/profile"), { waitUntil: "commit" });
    await page.waitForFunction(() =>
      [...document.querySelectorAll("h1, h2")].some(
        (heading) =>
          heading.checkVisibility() &&
          !heading.closest(".pending, .first-frame, .shell-header"),
      ),
    );
    await page.context().close();
  }
}
