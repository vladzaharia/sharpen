/**
 * The file chooser that a press opens. The browser hands choosers over only while someone listens:
 * a press sent together with the listener can arrive first, and its chooser is lost.
 * @param {import("playwright").Page} page @param {() => Promise<void>} press
 */
export async function fileChooser(page, press) {
  const opened = page.waitForEvent("filechooser");
  await page.evaluate(() => {});
  await press();
  return opened;
}
