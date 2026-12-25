import assert from "node:assert/strict";
import fs from "node:fs/promises";

// The My Profile sign-in methods panel, clicked through against the fixture-mocked account API.
// Shared by the dashboard profile check and the Stride profile check.

export const SIGN_IN_SHOTS =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-profile-review";
const widths = [
  [390, 844],
  [820, 1180],
  [1440, 900],
];
const HEADING = "Sign-in methods";
const WHO =
  "Your server’s administrators see which methods you use, not your email address.";
const LOCKED = "Sign in with Discord to change these.";

/** Fixture rules: the address `limited@` is rate limited; codes 00000000, 11111111 and 22222222 are wrong, expired and taken. */
export async function mockAccount(page, origin, initial = {}) {
  const state = {
    email: null,
    canChange: true,
    demo: false,
    hold: null,
    providers: [],
    writes: [],
    ...initial,
  };
  await page.route(`${origin}/api/account/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const fail = (status, error) => route.fulfill({ status, json: { error } });
    if (path === "/api/account/methods" && request.method() === "GET")
      return route.fulfill({
        json: {
          csrf: "account-csrf",
          canChange: state.canChange && !state.demo,
          methods: state.demo
            ? []
            : [
                {
                  id: "discord",
                  label: "Discord",
                  identity: "skater",
                  removable: false,
                  action: null,
                },
                {
                  id: "email",
                  label: "Email",
                  ...(state.email ? { identity: state.email } : {}),
                  removable: true,
                  action: state.email ? "remove" : "add",
                },
                ...["apple", "google"].map((id) => ({
                  id,
                  label: id === "apple" ? "Apple" : "Google",
                  removable: true,
                  action: state.providers.includes(id) ? "remove" : "add",
                })),
              ],
        },
      });
    const body = request.postDataJSON();
    state.writes.push({ path, body });
    if (state.hold) await state.hold.promise;
    if (path === "/api/account/email") {
      assert.deepEqual(Object.keys(body), ["address"]);
      if (body.address.startsWith("limited@"))
        return fail(429, "Too many tries. Wait a few minutes.");
      state.pending = body.address;
      return route.fulfill({ json: { request: "request-1" } });
    }
    if (path === "/api/account/email/verify") {
      assert.deepEqual(Object.keys(body).sort(), ["code", "request"]);
      if (body.code === "00000000") return fail(400, "That code didn’t work.");
      if (body.code === "11111111") return fail(400, "That code has expired.");
      if (body.code === "22222222")
        return fail(409, "This email is on another account");
      state.email = state.pending;
      return route.fulfill({ json: { added: true } });
    }
    if (path === "/api/account/methods/remove") {
      if (state.providers.includes(body.method)) {
        state.providers = state.providers.filter((id) => id !== body.method);
        return route.fulfill({ json: { removed: true } });
      }
      assert.deepEqual(body, { method: "email" });
      state.email = null;
      return route.fulfill({ json: { removed: true } });
    }
    return fail(404, "Not found.");
  });
  return state;
}

const SHORT = "a@b.co";
const LONG = "skater.with.a.very.long.name@example.com";

const pending = () => Promise.withResolvers();

async function noOverflow(page, label) {
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );
}

/**
 * Click through the panel at 390, 820 and 1440 px. `open` loads the profile and resolves once it is up;
 * `state` is what `mockAccount` returned for this page.
 */
export async function checkMySignIn(page, state, { surface, open }) {
  await fs.mkdir(SIGN_IN_SHOTS, { recursive: true });
  const original = page.viewportSize();
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    const shot = async (name, label = `${surface} ${width} ${name}`) => {
      await noOverflow(page, label);
      await page.screenshot({
        path: `${SIGN_IN_SHOTS}/${surface}-${width}-${name}.png`,
      });
    };
    const fresh = async (changes = {}, wait = true) => {
      Object.assign(
        state,
        {
          email: null,
          canChange: true,
          demo: false,
          hold: null,
          providers: [],
        },
        changes,
      );
      state.writes.length = 0;
      const read = page.waitForResponse(/\/api\/account\/methods/);
      await open();
      await read;
      if (wait)
        await page
          .getByRole("heading", { name: HEADING, exact: true })
          .waitFor();
    };
    const panel = () =>
      page
        .locator("section.staff-section")
        .filter({ has: page.getByRole("heading", { name: HEADING }) });
    const rows = async () =>
      panel()
        .locator(".my-methods > li")
        .evaluateAll((nodes) =>
          nodes.map((node) => Math.round(node.getBoundingClientRect().height)),
        );

    // Rows: Discord has no action, Email has one, and they share a height.
    await fresh();
    await panel().getByText(WHO, { exact: true }).waitFor();
    const initial = await rows();
    assert.equal(initial.length, 4);
    assert.ok(
      initial.every((height) => height === initial[0]),
      `${surface} ${width}: row heights ${initial}`,
    );
    const add = panel().getByRole("button", { name: "Add email", exact: true });
    assert.ok(await add.isEnabled());
    assert.equal(
      await add.evaluate((n) => getComputedStyle(n).cursor),
      "pointer",
    );
    await shot("panel");

    // Address step, with a refused address and a rate limit shown in place.
    await add.click();
    const dialog = page
      .getByRole("dialog", { name: "Add email" })
      .or(page.getByRole("region", { name: "Add email" }));
    await dialog.waitFor();
    const address = dialog.getByRole("textbox", { name: "Email" });
    const send = dialog.getByRole("button", { name: "Send code", exact: true });
    await shot("address");
    await address.fill("not-an-address");
    await send.click();
    await dialog.getByText("Invalid format.").waitFor();
    assert.equal(state.writes.length, 0);
    await shot("address-invalid");
    await address.fill("limited@example.com");
    await send.click();
    await dialog.getByText("Too many tries. Wait a few minutes.").waitFor();
    await shot("address-limited");

    // Code step: wrong, expired and taken stay in the dialog; the code field keeps its place.
    await address.fill("skater@example.com");
    await send.click();
    await dialog.getByText("Check skater@example.com for a code.").waitFor();
    const code = dialog.getByRole("textbox", { name: "Code" });
    assert.equal(await code.getAttribute("autocomplete"), "one-time-code");
    const box = await dialog.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width + 0.5);
    await shot("code");

    // The address notice: one, one line, informational; a long address shortens and nothing moves.
    const noticeAt = async (value) => {
      const notices = dialog.locator(".notice");
      assert.equal(await notices.count(), 1, `${surface} ${width}: one notice`);
      const notice = notices.first();
      await notice.locator("bdi").waitFor();
      // The dialog eases in, and until it stands every box in it is a little smaller.
      await dialog.evaluate((node) =>
        Promise.all(
          node
            .getAnimations({ subtree: true })
            .filter(
              ({ effect }) => effect?.getComputedTiming().endTime !== Infinity,
            )
            .map(({ finished }) => finished.catch(() => undefined)),
        ),
      );
      const found = await notice.evaluate((node) => {
        const style = getComputedStyle(node);
        const bdi = node.querySelector("bdi");
        const tops = [...node.querySelectorAll(".address-line > *")].map((el) =>
          Math.round(el.getBoundingClientRect().top),
        );
        return {
          role: node.getAttribute("role"),
          neutral: node.classList.contains("notice--neutral"),
          filled: !/rgba\(.*,\s*0\)$|transparent/.test(style.backgroundColor),
          rule: style.borderInlineStartWidth,
          oneLine: new Set(tops).size === 1,
          title: bdi.getAttribute("title"),
          cut: bdi.scrollWidth > bdi.clientWidth,
          text: node.textContent,
          height: node.getBoundingClientRect().height,
        };
      });
      const where = `${surface} ${width}`;
      assert.equal(found.role, "status", `${where}: notice is a status`);
      assert.ok(
        found.neutral && found.filled && found.rule === "3px",
        `${where}: informational styling`,
      );
      assert.ok(found.oneLine, `${where}: notice on one line`);
      assert.equal(found.title, value, `${where}: full address in the title`);
      assert.equal(
        found.text,
        `Check ${value} for a code.`,
        `${where}: notice text`,
      );
      const dialogBox = await dialog.boundingBox();
      const field = await code.boundingBox();
      return {
        found,
        offset: field.y - dialogBox.y,
        left: field.x - dialogBox.x,
        size: dialogBox.height,
      };
    };
    const shortNotice = await noticeAt("skater@example.com");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await add.click();
    const longAddress = `${"long".repeat(15)}@example.com`;
    await address.fill(longAddress);
    await send.click();
    await dialog.getByText(`Check ${longAddress} for a code.`).waitFor();
    const longNotice = await noticeAt(longAddress);
    assert.equal(
      longNotice.found.height,
      shortNotice.found.height,
      `${surface} ${width}: notice height changed with a long address`,
    );
    assert.equal(
      longNotice.offset,
      shortNotice.offset,
      `${surface} ${width}: Code field moved with a long address`,
    );
    assert.equal(
      longNotice.left,
      shortNotice.left,
      `${surface} ${width}: Code field moved sideways`,
    );
    assert.equal(
      longNotice.size,
      shortNotice.size,
      `${surface} ${width}: dialog height changed`,
    );
    await shot("code-long");
    if (width === 390)
      assert.ok(
        longNotice.found.cut,
        "The long address is cut with an ellipsis",
      );

    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await add.click();
    await address.fill("skater@example.com");
    await send.click();
    await dialog.getByText("Check skater@example.com for a code.").waitFor();
    const submit = dialog.getByRole("button", { name: "Add", exact: true });
    for (const [value, message, name] of [
      ["00000000", "That code didn’t work.", "code-wrong"],
      ["11111111", "That code has expired.", "code-expired"],
      ["22222222", "This email is on another account", "code-taken"],
    ]) {
      await code.fill(value);
      await submit.click();
      await dialog.getByText(message, { exact: true }).waitFor();
      await shot(name);
    }

    // Send again repeats step one's request, keeps the dialog and holds every control while it is out.
    const before = state.writes.length;
    state.hold = pending();
    await dialog
      .getByRole("button", { name: "Send again", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Send again", exact: true })
      .and(page.locator(":disabled"))
      .waitFor();
    assert.equal(state.writes.length, before + 1);
    assert.equal(state.writes.at(-1).path, "/api/account/email");
    const resent = state.hold.resolve;
    state.hold = null;
    resent();
    await dialog
      .getByRole("button", { name: "Send again", exact: true })
      .and(page.locator(":enabled"))
      .waitFor();
    await dialog.getByText("Check skater@example.com for a code.").waitFor();

    // In flight: the action keeps its label, looks disabled, and a second click sends nothing.
    await code.fill("12345678");
    state.hold = pending();
    const sent = state.writes.length;
    await submit.click();
    await page.waitForFunction(() =>
      [...document.querySelectorAll("[role=dialog] button")].some(
        (button) => button.textContent === "Add" && button.disabled,
      ),
    );
    assert.ok(await submit.isDisabled());
    assert.ok(
      await dialog.getByRole("button", { name: "Cancel" }).isDisabled(),
    );
    await submit.click({ force: true });
    await code.press("Enter");
    await shot("code-busy");
    assert.equal(state.writes.length, sent + 1, "a second submit sent a write");
    const release = state.hold.resolve;
    state.hold = null;
    release();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("Email added.", { exact: true }).waitFor();
    assert.equal(state.writes.length, sent + 1);
    await panel().getByText("skater@example.com", { exact: true }).waitFor();
    const remove = panel().getByRole("button", {
      name: "Remove email",
      exact: true,
    });
    await remove.waitFor();
    assert.deepEqual(
      await rows(),
      initial,
      `${surface} ${width}: rows moved after adding`,
    );
    await shot("added");

    // Remove: the safe action is first and focused; one write however often it is clicked.
    await remove.click();
    const confirm = page.getByRole("dialog", { name: "Remove email?" });
    await confirm.waitFor();
    await confirm
      .getByText("skater@example.com can no longer sign in.")
      .waitFor();
    const buttons = await confirm.getByRole("button").allTextContents();
    assert.ok(
      buttons.indexOf("Cancel") < buttons.indexOf("Remove"),
      buttons.join(),
    );
    await confirm.getByRole("button", { name: "Cancel" }).waitFor();
    await page.waitForFunction(
      () => document.activeElement?.textContent === "Cancel",
      null,
      { timeout: 4000 },
    );
    await shot("remove-confirm");
    state.hold = pending();
    const removing = state.writes.length;
    const go = confirm.getByRole("button", { name: "Remove", exact: true });
    // By key: Safari gives a clicked button no focus, and busy must not lose a held one.
    await go.press("Enter");
    await page.waitForFunction(() =>
      [...document.querySelectorAll("[role=dialog] button")].some(
        (button) =>
          button.textContent === "Remove" &&
          button.getAttribute("aria-disabled") === "true" &&
          button === document.activeElement,
      ),
    );
    await go.click({ force: true });
    await go.press("Enter");
    await shot("remove-busy");
    assert.equal(
      state.writes.length,
      removing + 1,
      "a second press sent a write",
    );
    const done = state.hold.resolve;
    state.hold = null;
    done();
    await confirm.waitFor({ state: "hidden" });
    await page.getByText("Email removed.", { exact: true }).waitFor();
    await panel()
      .getByRole("button", { name: "Add email", exact: true })
      .waitFor();
    assert.deepEqual(
      await rows(),
      initial,
      `${surface} ${width}: rows moved after removing`,
    );
    await shot("removed");

    // Apple and Google link with a plain form post to the auth host and remove with a confirmation.
    await fresh({ providers: [] });
    for (const id of ["apple", "google"]) {
      const form = panel().locator(`form[action$="/auth/link/${id}"]`);
      assert.equal(await form.getAttribute("method"), "post");
      assert.deepEqual(
        await form
          .locator("input")
          .evaluateAll((nodes) => nodes.map((n) => n.name)),
        ["csrf", "next"],
      );
      assert.ok(
        await form
          .getByRole("button", {
            name: id === "apple" ? "Link Apple" : "Link Google",
            exact: true,
          })
          .isEnabled(),
      );
    }
    await panel().scrollIntoViewIfNeeded();
    await shot("providers-add");
    await fresh({ providers: ["apple", "google"] });
    assert.deepEqual(await rows(), initial);
    assert.equal(await panel().locator("form").count(), 0);
    await panel().scrollIntoViewIfNeeded();
    await shot("providers-linked");
    await panel()
      .getByRole("button", { name: "Remove Google", exact: true })
      .waitFor();
    await panel()
      .getByRole("button", { name: "Remove Apple", exact: true })
      .click();
    const gone = page.getByRole("dialog", { name: "Remove Apple?" });
    await gone.waitFor();
    await shot("providers-remove-confirm");
    const providerWrites = state.writes.length;
    await gone.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByText("Apple removed.", { exact: true }).waitFor();
    assert.deepEqual(state.writes.slice(providerWrites), [
      { path: "/api/account/methods/remove", body: { method: "apple" } },
    ]);

    // A long address stays on one line beside a Remove button that does not move.
    assert.equal(LONG.length, 40);
    const measure = async (email) => {
      await fresh({ email });
      await panel()
        .getByRole("button", { name: "Remove email", exact: true })
        .waitFor();
      return panel()
        .locator(".my-methods")
        .evaluate((list) => {
          const [discord, mail] = [...list.children];
          const value = mail.querySelector(".method-value");
          const box = (node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return [x, y, width, height].map((n) => Math.round(n * 10) / 10);
          };
          return {
            line: box(discord.querySelector(".method-value"))[3],
            value: box(value),
            title: value.getAttribute("title"),
            text: value.textContent,
            button: box(mail.querySelector("button")),
            row: box(mail),
          };
        });
    };
    const short = await measure(SHORT);
    await shot("short-address");
    const long = await measure(LONG);
    await shot("long-address");
    for (const [name, got] of [
      ["short", short],
      ["long", long],
    ]) {
      assert.equal(
        got.value[3],
        got.line,
        `${surface} ${width}: ${name} address is not on one line (${got.value[3]} vs ${got.line})`,
      );
    }
    assert.equal(long.text, LONG);
    assert.equal(long.title, LONG);
    assert.deepEqual(
      long.button,
      short.button,
      `${surface} ${width}: Remove moved between a short and a long address`,
    );
    assert.equal(
      long.row[3],
      short.row[3],
      `${surface} ${width}: row height changed`,
    );

    // A session that did not start with Discord reads only: same labels, disabled, the reason in place of the line.
    for (const [email, name] of [
      [null, "read-only"],
      ["skater@example.com", "read-only-email"],
    ]) {
      await fresh({ canChange: false, email });
      await panel().getByText(LOCKED, { exact: true }).waitFor();
      assert.equal(await panel().getByText(WHO).count(), 0);
      const label = email ? "Remove email" : "Add email";
      const locked = panel().getByRole("button", { name: label, exact: true });
      assert.ok(
        await locked.isDisabled(),
        `${surface} ${width}: ${label} enabled`,
      );
      await shot(name);
    }

    // A demo session has no panel.
    await fresh({ demo: true }, false);
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole("heading", { name: HEADING }).count(), 0);
    assert.equal(await page.getByText(LOCKED).count(), 0);
  }
  if (original) await page.setViewportSize(original);
}
