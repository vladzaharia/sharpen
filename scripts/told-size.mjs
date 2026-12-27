/** WebKit on Linux sometimes gives a window a new size and never tells the page: no resize, no
 * change of a media query, while the styles already follow the new width. The page then keeps the
 * parts of the old one, which no reader sees. A page that was not told is given the size again.
 * @param {import("playwright").BrowserContext} context */
export function tellSizes(context) {
  context.on("page", (page) => {
    const set = page.setViewportSize.bind(page);
    page.setViewportSize = async (size) => {
      const old = page.viewportSize();
      if (!old || (old.width === size.width && old.height === size.height))
        return set(size);
      // A page on its way to another address answers nothing, and opens at its size by itself.
      const listens = await page
        .evaluate(() => {
          const told = { yes: false };
          window.toldSize = told;
          addEventListener("resize", () => (told.yes = true), { once: true });
          return true;
        })
        .catch(() => false);
      await set(size);
      if (!listens) return;
      const told = () =>
        page.evaluate(() => window.toldSize?.yes ?? true).catch(() => true);
      for (let again = 0; again < 3; again++) {
        for (let asked = 0; asked < 20; asked++) {
          if (await told()) return;
          await new Promise((done) => setTimeout(done, 50));
        }
        await set({ width: size.width + 1, height: size.height });
        await set(size);
      }
    };
  });
  return context;
}
