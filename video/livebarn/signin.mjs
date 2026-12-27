import { chromium } from "playwright-core";

const api = "https://prod-watch-oktaapi.livebarn.com";
const login = "https://auth.watch.livebarn.com";
const back = "https://watch.livebarn.com";
// The API that starts the sign-in, its login page, and the hosts that page loads
// its bot check, form and pictures from. Every other name fails to resolve. That
// includes the web app, which must not spend the code we came for.
const resolve =
  "MAP * ~NOTFOUND, EXCLUDE prod-watch-oktaapi.livebarn.com, EXCLUDE auth.watch.livebarn.com, EXCLUDE *.awswaf.com, EXCLUDE cdn.auth0.com, EXCLUDE livebarn-prod-auth0-static-data.s3.us-east-1.amazonaws.com";
const challenge =
  'input[name="captcha"], iframe[src*="captcha" i], [data-captcha-provider], #captcha-container';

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

/** The page is on its way back to the web app, with or without a code. */
const returning = (request) =>
  request.isNavigationRequest() &&
  request.frame() === request.frame().page().mainFrame() &&
  new URL(request.url()).origin === back;

/** LiveBarn's login saying wrong login or blocked: its answer to the form
 * itself. A 403 may also be a bot check standing in front of the login, so it
 * counts only with the login's own form or error. A server error says neither. */
const turnedDown = async (answer) => {
  if (
    new URL(answer.url()).origin !== login ||
    answer.request().method() !== "POST"
  )
    return false;
  if (answer.status() !== 403) return [400, 401, 429].includes(answer.status());
  return (
    !answer.headers()["x-amzn-waf-action"] &&
    /name="(username|password)"|data-error-code|id="error-element/.test(
      await answer.text().catch(() => ""),
    )
  );
};

/** The one-use code, only from the web app's exact return address. */
function codeFrom(request) {
  const url = new URL(request.url());
  const code = url.searchParams.get("code");
  if (request.method() !== "GET" || url.pathname !== "/authorize" || !code)
    throw new Error("return");
  return code;
}

/**
 * Use the provider's sign-in form in a clean browser, which holds the cookies the
 * API set for this sign-in and nothing else. No account state is persisted. A
 * challenge ends this attempt and must never trigger password retries or an
 * alternate grant. A failure names the step it happened at and nothing more.
 */
export async function signIn(email, password, cookies, browserType) {
  if (!email || !password) throw new Error("sign_in_page");
  let step = "sign_in_page";
  let browser;
  try {
    browser = await launch(browserType);
    const context = await browser.newContext();
    await context.addCookies(
      cookies.map(([name, value]) => ({
        name,
        value,
        url: api,
        secure: true,
        httpOnly: true,
      })),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    const ours = async () => {
      if (new URL(page.url()).origin !== login) throw new Error("origin");
      if (await page.locator(challenge).count()) throw new Error("challenge");
      const shown = await page.locator('input[name="username"]').inputValue();
      return shown.trim().toLowerCase() === email.trim().toLowerCase();
    };
    const query = new URLSearchParams({
      ui_locales: "en",
      "ext-login-email": email,
    });
    await page.goto(`${api}/oauth2/authorization/auth0?${query}`, {
      waitUntil: "domcontentloaded",
    });
    const field = page.locator('input[type="password"]:visible');
    const account = page.locator('input[name="username"]:visible');
    await field.or(account).first().waitFor();
    if (!(await field.count())) {
      // The page may ask to confirm the address first. Once.
      if (!(await ours())) {
        if (await account.inputValue()) throw new Error("account");
        await account.fill(email);
      }
      await page
        .locator('button[type="submit"]:visible')
        .filter({ hasText: /continue/i })
        .click();
      await field.waitFor();
    }
    if (!(await ours())) throw new Error("account");
    await field.fill(password);
    step = "unanswered";
    const [request] = await Promise.all([
      Promise.race([
        page.waitForEvent("request", returning),
        page
          .waitForEvent(
            "response",
            (answer) =>
              answer.status() >= 400 && answer.request().isNavigationRequest(),
          )
          .then(async (answer) => {
            if (await turnedDown(answer)) step = "password";
            throw new Error(step);
          }),
      ]),
      page
        .locator('button[type="submit"]:visible')
        .filter({ hasText: /log ?in/i })
        .click(),
    ]);
    return codeFrom(request);
  } catch {
    throw new Error(step);
  } finally {
    await browser?.close();
  }
}
