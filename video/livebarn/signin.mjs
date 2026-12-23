import { chromium } from "playwright-core";

const watch = "https://watch.livebarn.com";
const login = "https://auth.watch.livebarn.com";
// LiveBarn, plus the hosts its sign-in page loads its bot check and form from.
// Every other name fails to resolve.
const resolve =
  "MAP * ~NOTFOUND, EXCLUDE livebarn.com, EXCLUDE *.livebarn.com, EXCLUDE *.awswaf.com, EXCLUDE cdn.auth0.com";

export async function launch(browserType = chromium) {
  const options = {
    headless: true,
    executablePath: process.env.HONE_BROWSER_PATH || undefined,
    args: [`--host-resolver-rules=${resolve}`],
  };
  try {
    return await browserType.launch({ ...options, chromiumSandbox: true });
  } catch {
    // The sandbox needs kernel namespaces that some container runtimes withhold.
    process.stderr.write("sign_in_browser_without_sandbox\n");
    return await browserType.launch(options);
  }
}

/**
 * Use the provider's sign-in form in a clean browser. No cookies or account
 * state are persisted. A challenge ends this attempt and must never trigger
 * password retries or an alternate grant.
 */
export async function signIn(email, password) {
  if (!email || !password) throw new Error("unauthorized");
  const browser = await launch();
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
