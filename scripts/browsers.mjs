import { chromium, firefox, webkit } from "playwright";
import { holidayKey, windows } from "../src/core/holidays.ts";
import { tellSizes } from "./told-size.mjs";

// The browsers every check opens. A holiday's theme comes on by itself, so
// without a word about it a check would see another page in June than in May.
// Each window here has already turned every holiday off. A check that wears one
// says so: it clears `sharpen_holiday`, or sets it itself.

/** Every holiday around today, and around the days a check sets its clock to. */
const years = [
  ...new Set(
    [new Date().getUTCFullYear(), 2026, 2030].flatMap((year) => [
      year - 1,
      year,
      year + 1,
    ]),
  ),
];
const mark = years
  .flatMap(windows)
  .map((window) => `${holidayKey(window)}.off`)
  .join("~");
/** The word that every holiday is off, for a check that opens another site of its own. */
export const undressed = { name: "sharpen_holiday", value: mark, path: "/" };
const { hostname } = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
const plain = [
  ...new Set([
    "127.0.0.1",
    "localhost",
    ".sharpen.localhost",
    /^[\d.]+$|^localhost$/.test(hostname)
      ? hostname
      : hostname.replace(/^\.?/, "."),
  ]),
].map((domain) => ({ ...undressed, domain }));

/** @template {import("playwright").BrowserContext} C @param {C} context */
async function undress(context) {
  await context.addCookies(plain);
  const clear = context.clearCookies.bind(context);
  context.clearCookies = async (which) => {
    await clear(which);
    if (!which) await context.addCookies(plain);
  };
  return context;
}

for (const type of [chromium, firefox, webkit]) {
  const launch = type.launch.bind(type);
  type.launch = async (options) => {
    const browser = await launch(options);
    const open = browser.newContext.bind(browser);
    browser.newContext = async (settings) => {
      const context = await undress(await open(settings));
      return type === webkit ? tellSizes(context) : context;
    };
    browser.newPage = async (settings) => {
      const context = await browser.newContext(settings);
      const page = await context.newPage();
      // Such a page owns its context, as Playwright's own does: closing it ends both,
      // and whoever closes it waits for both.
      page.close = (options) => context.close(options);
      return page;
    };
    return browser;
  };
  const persist = type.launchPersistentContext.bind(type);
  type.launchPersistentContext = async (folder, options) =>
    undress(await persist(folder, options));
}

export { chromium, firefox, webkit };
