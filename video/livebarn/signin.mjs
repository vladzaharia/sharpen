import { chromium } from "playwright-core";

const watch = "https://watch.livebarn.com";
const login = "https://auth.watch.livebarn.com";

/**
 * Use the provider's sign-in form in a clean browser. No cookies or account
 * state are persisted. A challenge ends this attempt and must never trigger
 * password retries or an alternate grant.
 */
export async function signIn(email, password) {
  if (!email || !password) throw new Error("unauthorized");
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.HONE_BROWSER_PATH || undefined,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(25000);
    await page.goto(watch, { waitUntil: "domcontentloaded" });
    if (new URL(page.url()).origin !== watch) throw new Error("unauthorized");
    await page
      .getByRole("button", { name: "Decline all", exact: true })
      .click({ timeout: 3500 })
      .catch(() => {});
    await page.locator('input[name="username"]').fill(email);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const field = page.locator('input[type="password"]');
    await field.waitFor();
    if (new URL(page.url()).origin !== login) throw new Error("unauthorized");
    const identity = await page.locator('input[name="username"]').inputValue();
    if (identity.trim().toLowerCase() !== email.trim().toLowerCase())
      throw new Error("unauthorized");
    await field.fill(password);
    const [exchange] = await Promise.all([
      page.waitForResponse((response) => {
        const u = new URL(response.url());
        return (
          u.origin === login &&
          u.pathname === "/oauth/token" &&
          response.request().method() === "POST" &&
          response.status() === 200
        );
      }),
      page
        .locator('button[type="submit"]')
        .filter({ hasText: /log ?in/i })
        .click(),
    ]);
    const result = await exchange.json();
    if (
      typeof result.access_token !== "string" ||
      result.token_type?.toLowerCase() !== "bearer"
    )
      throw new Error("unauthorized");
    return result.access_token;
  } catch {
    throw new Error("unauthorized");
  } finally {
    await browser.close();
  }
}
