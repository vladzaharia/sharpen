import assert from "node:assert/strict";
import { authUrl, publicUrl } from "../src/hosts.ts";
import { accountTrigger, openAccount } from "./account-controls.mjs";
import { assertToastClear, fixtureMedia } from "./browser-media.mjs";
import {
  guildId,
  meFields,
  mockPlayer,
  PINNED_NOW,
} from "./player-checks/fixture.mjs";

import { mockTours, offer } from "./tours/harness.mjs";

// Reproduce the insets provided by a folded screen. The browser test drives
// the same mounted frame through each pose so navigation state must survive.
export async function checkRail(page, destinations, invitation) {
  const original = page.viewportSize();
  const screen = page.getByRole("banner").first();
  const nav = page.getByRole("navigation", { name: "Places" });
  await nav.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const address = page.url();
  await page.setViewportSize({ width: 466, height: 678 });
  // The native shell accepts a continuous gap as short as 340 points.
  for (const pose of [
    ["right", 84, 174],
    ["left", 84, 174],
    ["right", 72, 304],
    ["left", 72, 304],
    ["right", 84, 304],
    ["left", 84, 304],
    ["left", 72, 304, true],
    ["right", 84, 304, true],
  ]) {
    const [side, width, top, enlarged] = pose;
    await page.evaluate(([side, width, top, enlarged]) => {
      const root = document.documentElement;
      if (
        getComputedStyle(root)
          .getPropertyValue("--sharpen-adaptive-edges")
          .trim() !== "1"
      )
        throw Error("App did not opt into adaptive edges");
      root.dataset.sharpenRail = side;
      root.style.fontSize = enlarged ? "200%" : "";
      for (const edge of ["left", "right"])
        root.style.setProperty(
          `--sharpen-inset-${edge}`,
          edge === side ? `${width}px` : "0px",
        );
      root.style.setProperty("--sharpen-rail-top", `${top}px`);
      root.style.setProperty("--sharpen-rail-bottom", "34px");
    }, pose);
    const box = await nav.boundingBox();
    const content = await screen.boundingBox();
    assert.equal(content.width, 466 - width);
    assert.equal(content.x, side === "left" ? width : 0);
    if (enlarged) {
      assert.equal(box.x, content.x);
      assert.equal(box.width, content.width);
      assert.equal(box.y + box.height, 678);
    } else {
      assert.deepEqual(box, {
        x: side === "left" ? 0 : 466 - width,
        y: top,
        width,
        height: 644 - top,
      });
    }
    if (invitation && !enlarged) {
      await page.waitForFunction(() => {
        const coach = document
          .querySelector(".coach--offer")
          ?.getBoundingClientRect();
        const viewport = document
          .querySelector("header")
          .getBoundingClientRect();
        return (
          coach &&
          coach.left >= viewport.left &&
          coach.right <= viewport.right &&
          coach.top >= 0 &&
          coach.bottom <= innerHeight
        );
      });
      const start = invitation.getByRole("button", { name: "Start tour" });
      const rect = await start.boundingBox();
      assert.ok(rect && rect.y + rect.height <= (enlarged ? box.y : 678));
      await start.click({ trial: true });
      if (top === 174 && process.env.SHARPEN_SCREENSHOTS) {
        await page.screenshot({
          path: `${process.env.SHARPEN_SCREENSHOTS}/stride-tour-${side}.png`,
        });
      }
    }
    // The page may still be settling after the type grew: what counts is where it comes to rest.
    const measure = () =>
      nav.locator(":scope > a, :scope > button").evaluateAll((elements) =>
        elements.map((element) => {
          const rail = element.parentElement.getBoundingClientRect();
          const rect = element.getBoundingClientRect();
          const label = element.querySelector(":scope > span:not([class])");
          const top = document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
          );
          const faults = [
            label.getBoundingClientRect().height >
              parseFloat(getComputedStyle(label).lineHeight) + 0.5 &&
              "its label takes two lines",
            (rect.left < rail.left ||
              rect.right > rail.right ||
              rect.top < rail.top ||
              rect.bottom > rail.bottom) &&
              "it leaves the rail",
            (rect.width < 44 || rect.height < 44) && "it is too small",
            !element.contains(top) && `${top?.className || top} covers it`,
          ].filter(Boolean);
          return faults.length && `${label.textContent}: ${faults.join(", ")}`;
        }),
      );
    let targets = await measure();
    for (let tries = 0; targets.some(Boolean) && tries < 50; tries++) {
      await page.waitForTimeout(100);
      targets = await measure();
    }
    assert.equal(targets.length, destinations, "All destinations are present");
    assert.deepEqual(
      targets.filter(Boolean),
      [],
      `${side} ${width}×${644 - top} at ${enlarged ? 200 : 100}%: every link and label fits`,
    );
  }
  await page.evaluate(() => {
    const root = document.documentElement;
    delete root.dataset.sharpenRail;
    root.style.removeProperty("font-size");
    for (const key of ["inset-left", "inset-right", "rail-top", "rail-bottom"])
      root.style.removeProperty(`--sharpen-${key}`);
  });
  // Without the report of a fold the four are back along the bottom.
  const flat = await nav.boundingBox();
  assert.deepEqual([flat.x, flat.width], [0, 466]);
  assert.equal(flat.y + flat.height, 678);
  assert.equal(page.url(), address);
  await page.setViewportSize(original);
}

// Emulate live iOS body-size changes while the player has an unsaved note.
// Leave the real root, observer and sheet layout in charge of the result.
async function checkDynamicType(page) {
  const body = page.locator(".ios-body-size");
  assert.equal(await body.count(), 1);
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  const note = page.getByRole("textbox", { name: "Note" });
  await note.fill("Leaving early");
  for (const points of [14, 23, 34, 40, 53, 17]) {
    await body.evaluate((element, size) => {
      element.style.fontSize = `${size}px`;
    }, points);
    await page.waitForFunction((size) => {
      const root = getComputedStyle(document.documentElement);
      const field = document.activeElement;
      if (
        !field.matches("textarea") ||
        Math.abs(parseFloat(root.fontSize) - (16 * size) / 17) >= 0.01
      )
        return false;
      const box = field.getBoundingClientRect();
      const x = box.left + box.width / 2;
      return [box.top + 4, box.bottom - 4].every(
        (y) => document.elementFromPoint(x, y) === field,
      );
    }, points);
    assert.equal(await note.inputValue(), "Leaving early");
    if (points === 53) {
      const save = page
        .getByRole("dialog")
        .getByRole("button", { name: "Save", exact: true });
      await save.scrollIntoViewIfNeeded();
      await save.click({ trial: true });
    }
  }
}

// The docked keyboard resizes the web view. WebKit can still report the
// previous visual viewport, or even a zero height, after folding the phone.
export async function checkKeyboardDraft(page, receipt) {
  // A sheet below 1100 px, and from there the same task in the side pane.
  // It can stand over another sheet: the one with the words is meant.
  const dialog = page
    .locator('[role="dialog"], .shell-side--task')
    .filter({ has: page.locator("textarea") });
  const draft = dialog.locator("textarea");
  const text = "Wear red\nGate 3\nRoom 4\nPads on\nBy 8";
  const message = "Home game tonight so bring both jerseys and the tape";
  await draft.tap();
  await draft.fill(text);
  const afterLayout = (element) =>
    new Promise((resolve) => {
      const ready = new ResizeObserver(() => {
        ready.disconnect();
        resolve();
      });
      ready.observe(element);
    });
  let tabletHeight;
  for (const [width, height, stale, scale, points] of [
    // Keep the full form between the keyboard and the top edge when
    // the receipt can fit beside it, even on the smallest tablet.
    [1133, 284, 284, 1],
    // At the smallest type the modal narrows but keeps its fixed padding.
    [1133, 284, 0, 1, 14],
    [1133, 284, 284, 1, 17],
    [1400, 408, 0, 1],
    // A live type change can resize both the draft and its actions.
    // The same size should fit the same draft from either direction.
    [960, 408, 0, 1, 34],
    [960, 408, 0, 1, 40],
    [960, 408, 0, 1, 34],
    [960, 408, 0, 1, 17],
    // A small phone rotated while typing leaves just 101 points above
    // the keyboard. The receipt needs its own space beside the draft.
    [375, 319, 319, 1],
    [667, 101, 101, 1],
    [667, 101, 0, 2],
    [375, 319, 0, 1],
    // Even less room when the keyboard also has a suggestion bar.
    [375, 357, 357, 1],
    [712, 76, 76, 1],
    [712, 76, 0, 2],
    [375, 391, 357, 1],
    [382, 306, 0, 1],
    [867, 337, 144, 1],
    // A live type change can unpin the actions without resizing the frame.
    [867, 337, 144, 1, 16],
    [867, 337, 144, 1, 17],
    [867, 337, 144, 1, 23],
    [867, 337, 144, 1, 17],
    [382, 306, 0, 1],
    // In the narrow view both the audience and the actions fit alongside
    // two lines at the largest regular text sizes.
    [382, 306, 144, 1, 14],
    [382, 306, 144, 1, 21],
    [382, 306, 144, 1, 23],
    [382, 306, 0, 1, 17],
    [382, 306, 0, 2],
    // At maximum type this message fits in the unfolded field. Folding
    // scrolls the text to the caret without displacing the panel.
    [867, 337, 337, 1, 53],
    [382, 306, 144, 1, 53],
    [667, 101, 0, 1, 53],
    [712, 76, 0, 1, 53],
  ]) {
    const top = (height - height / scale) / 2;
    await page.evaluate(
      ([stale, scale, top]) => {
        const root = document.documentElement;
        root.toggleAttribute("data-sharpen-keyboard-frame", true);
        root.toggleAttribute("data-sharpen-keyboard-zoomed", scale > 1);
        if (scale > 1)
          root.style.setProperty("--sharpen-keyboard-scale", scale);
        else root.style.removeProperty("--sharpen-keyboard-scale");
        Object.defineProperties(visualViewport, {
          height: { configurable: true, value: stale },
          offsetTop: { configurable: true, value: top || 32 },
        });
        visualViewport.dispatchEvent(new Event("resize"));
      },
      [stale, scale, top],
    );
    await page.setViewportSize({ width, height });
    if (points) {
      await page.locator(".ios-body-size").evaluate((probe, size) => {
        probe.style.fontSize = `${size}px`;
      }, points);
      await page.waitForFunction((size) => {
        const root = getComputedStyle(document.documentElement);
        return Math.abs(parseFloat(root.fontSize) - (16 * size) / 17) < 0.01;
      }, points);
    }
    if (points === 53 && width === 867) await draft.fill(message);
    // Complete a layout at each pose. Driving both folds in one frame
    // would give ResizeObserver two identical outer sizes.
    await dialog.evaluate(afterLayout);
    // A sheet that moves to the side leaves itself behind, over the words, for a moment.
    await page.waitForFunction(() => !document.querySelector(".layer-leaving"));
    const layout = await draft.evaluate(
      (field, { bottom, top }) => {
        const layer = field.closest('[role="dialog"], .shell-side--task');
        const frame = layer.parentElement.getBoundingClientRect();
        const footer = layer
          .querySelector(".layer-footer")
          .getBoundingClientRect();
        const visible = (node) => {
          if (!node) return false;
          const box = node.getBoundingClientRect();
          const x = box.left + box.width / 2;
          return [box.top + 2, box.top + box.height / 2, box.bottom - 2].every(
            (y) =>
              y >= top &&
              y <= bottom &&
              node.contains(document.elementFromPoint(x, y)),
          );
        };
        // The painted head is slanted: its title's middle is what must show,
        // not the corners of the box around it.
        const titleShows = (node) => {
          const box = node.getBoundingClientRect();
          const at = [box.left + box.width / 2, box.top + box.height / 2];
          return (
            box.top >= top &&
            box.bottom <= bottom &&
            node.contains(document.elementFromPoint(...at))
          );
        };
        const audience = layer.querySelector(".pgame-who-sees");
        const game = layer.querySelector(".gd-cancel-game");
        const sheet = layer.classList.contains("sheet");
        const pane = layer.classList.contains("shell-side--task");
        const timing = layer.querySelector('[role="combobox"]');
        const style = getComputedStyle(field);
        const panel = layer.getBoundingClientRect();
        const box = field.getBoundingClientRect();
        const ring =
          parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return {
          fieldHeight: box.height,
          ring:
            box.top >= panel.top + ring && box.bottom <= panel.bottom - ring,
          tablet: {
            heading: titleShows(
              layer.querySelector(".page-sheet-title .display") ??
                layer.querySelector(".layer-heading h2"),
            ),
            // Rally's announcement is posted as written: it has no Timing, and
            // is written in a sheet or in the side pane.
            timingLabel:
              sheet ||
              (!timing &&
                Boolean(
                  layer.querySelector(".rally-announcement-form__form"),
                )) ||
              visible(timing?.labels[0]),
            // A sheet about one game keeps it in sight; the note carries none.
            game: !game || visible(game),
            rinkTime: !game || visible(game.querySelector(".calendar-time")),
            visitorTime:
              !game || visible(game.querySelector(".calendar-visitor")),
            aligned:
              sheet || pane
                ? innerWidth - panel.right <= 24
                : Math.abs(panel.left + panel.right - innerWidth) < 1,
          },
          timing: !timing || visible(timing),
          context: visible(field.labels[0]) && (!audience || visible(audience)),
          lines:
            (field.clientHeight +
              1 -
              parseFloat(style.paddingTop) -
              parseFloat(style.paddingBottom)) /
            parseFloat(style.lineHeight),
          focused: document.activeElement === field && visible(field),
          receiptRoom:
            panel.top >= top + 48 ||
            ((innerHeight <= 101 || innerWidth >= 960) && panel.left >= 48),
          aboveKeyboard: Math.abs(frame.bottom - bottom) < 1,
          anchoring: CSS.supports("overflow-anchor", "none")
            ? getComputedStyle(layer).getPropertyValue("overflow-anchor")
            : null,
          // Text scrolls under the bottom padding, so a line there shows too.
          shown:
            (field.clientHeight + 1 - parseFloat(style.paddingTop)) /
            parseFloat(style.lineHeight),
          scrolled: field.scrollTop > 0,
          lastLine:
            field.scrollTop + field.clientHeight >= field.scrollHeight - 1,
          selection: [field.value, field.selectionStart, field.selectionEnd],
          actions:
            visible(layer.querySelector('[type="submit"]')) &&
            footer.bottom <= panel.bottom + 1,
          // While a phone's keyboard is up, the act leaves a sheet to the field.
          away:
            document.documentElement.hasAttribute("data-keyboard") &&
            layer.matches(".sheet, .modal"),
        };
      },
      { bottom: top + height / scale, top },
    );
    const value = points === 53 ? message : text;
    assert.deepEqual(layout.selection, [value, value.length, value.length]);
    assert.ok(
      layout.focused && layout.lastLine,
      "Keep the active line in view",
    );
    // Room beside the panel matters when there is a receipt to put there.
    assert.ok(
      layout.aboveKeyboard && (!receipt || layout.receiptRoom),
      "Keep the panel above the keyboard and clear of the receipt",
    );
    if (height <= 101) {
      assert.ok(
        layout.ring && layout.lines >= 1,
        "Keep the focus ring, active line and receipt clear",
      );
      if (scale === 1 && !points) {
        assert.ok(
          layout.context && (height === 76 || layout.lines >= 2),
          "Keep the label and audience visible in landscape",
        );
        if (receipt) await assertToastClear(page, "Landscape note");
        if (receipt && height === 76) {
          const before = await draft.boundingBox();
          await receipt.locator("button").tap();
          await receipt.waitFor({ state: "hidden" });
          assert.deepEqual(
            await draft.boundingBox(),
            before,
            "Dismissing a receipt moved the note",
          );
          await draft.focus();
          // Let the initial caret reveal finish before scrolling to the
          // actions. Otherwise WebKit can undo that scroll in the same frame.
          await draft.evaluate(afterLayout);
        }
      }
    } else if (points === 53) {
      assert.equal(layout.scrolled, width === 382, "The draft wraps on fold");
      if (width === 867) continue;
      if (layout.anchoring !== null)
        assert.equal(
          layout.anchoring,
          "none",
          "Keep the panel independent of the text",
        );
    } else if (scale === 1) {
      assert.equal(
        layout.actions,
        !layout.away,
        layout.away ? "The act leaves while one types" : "Show the full action",
      );
      if (width >= 960 && points > 17) {
        assert.ok(
          layout.ring && layout.lines >= 2,
          "Keep the enlarged draft in view",
        );
        if (points === 34) {
          tabletHeight ??= layout.fieldHeight;
          assert.equal(
            layout.fieldHeight,
            tabletHeight,
            "The same type size changed the draft height",
          );
        }
      } else if (width >= 960) {
        const checks = {
          ...layout.tablet,
          timing: layout.timing,
          audience: layout.context,
          ring: layout.ring,
          twoLines: layout.shown >= 2,
        };
        assert.deepEqual(
          Object.keys(checks).filter((key) => !checks[key]),
          [],
          `${width}×${height} tablet editor has clipped or misplaced content`,
        );
        if (receipt) await assertToastClear(page, "Tablet note");
      }
      if (height === 319) assert.ok(layout.timing, "Keep Timing fully visible");
      if (width === 382 && (points === 21 || points === 23))
        assert.ok(
          layout.context && layout.lines >= 2,
          "Show the label, audience and two lines",
        );
      continue;
    }
    if (layout.away) continue;
    // On the shortest screens or at large type a swipe still reaches the actions.
    await dialog.evaluate((layer) => {
      layer.scrollTop = layer.scrollHeight;
    });
    await page.waitForFunction(
      ({ start, end }) => {
        const button = document.querySelector(
          ':is([role="dialog"], .shell-side--task) [type="submit"]',
        );
        const { top, bottom, left, width } = button.getBoundingClientRect();
        return (
          top >= start &&
          bottom <= end &&
          button.contains(
            document.elementFromPoint(left + width / 2, (top + bottom) / 2),
          )
        );
      },
      { start: top, end: top + height / scale },
    );
  }
  // The keyboard goes, and the act is back.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: innerHeight },
      offsetTop: { configurable: true, value: 0 },
    });
    document.activeElement?.blur();
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await dialog.locator('[type="submit"]').waitFor();
}

export async function checkNative(browser, origin) {
  const url = new URL(origin);
  url.hostname = "sharpen.localhost";
  const start = publicUrl(`/apps/player?guild=${guildId}`, url.origin);
  const host = new URL(start).origin;
  for (const suffix of [
    "Android Stride direct",
    "Android Stride fdroid",
    "Android Stride play",
    "Android Rally direct",
    "iOS Stride",
  ]) {
    const context = await browser.newContext({
      userAgent: `Mozilla/5.0 SharpenNative/1 ${suffix}`,
      hasTouch: suffix === "iOS Stride",
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await page.clock.install({ time: PINNED_NOW * 1000 });
      await fixtureMedia(page);
      const state = await mockPlayer(page, host);
      await page.goto(start);
      const nav = page.getByRole("navigation", { name: "Places" });
      const logo = page
        .getByRole("banner")
        .first()
        .getByRole("link", { name: /^(Stride|Rally), home$/ });
      await nav.getByRole("button", { name: "Everything" }).click();
      await page
        .getByRole("link", { name: "All settings", exact: true })
        .click();
      // Settings is a sheet, and Sign out is in its account view.
      await page
        .getByRole("dialog", { name: "Settings", exact: true })
        .getByRole("link", { name: "Account", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Account", exact: true })
        .getByRole("button", { name: "Sign out", exact: true })
        .waitFor();
      assert.equal(
        await page
          .getByRole("link", { name: /Switch apps|My apps|Account|Rally/ })
          .count(),
        0,
      );
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      assert.equal(new URL(await logo.getAttribute("href"), host).origin, host);
      const panel = await openAccount(page);
      const identity = panel.getByRole("link", {
        name: "My profile",
        exact: true,
      });
      assert.equal(
        new URL(await identity.getAttribute("href"), host).origin,
        host,
      );
      assert.equal(await panel.getByRole("link", { name: /Rally/ }).count(), 0);
      // The account door stays, and leads to the account part of this app.
      const account = panel.getByRole("link", { name: "Account", exact: true });
      const to = new URL(await account.getAttribute("href"), host);
      assert.equal(to.origin, host);
      // It opens beside whatever page this is.
      assert.equal(to.searchParams.get("side"), "account");
      for (const href of await panel
        .getByRole("link")
        .evaluateAll((links) => links.map((link) => link.href)))
        assert.equal(new URL(href).origin, host, `${suffix}: ${href}`);
      await account.click();
      await panel.waitFor({ state: "hidden" });
      // The account view takes the focus. It names no way back to Settings, which it did not
      // come from.
      const view = page.getByRole("dialog", {
        name: "Account",
        exact: true,
      });
      await view.locator(":focus").waitFor();
      assert.equal(
        await view.getByRole("button", { name: "Back to Settings" }).count(),
        0,
      );
      await page
        .getByRole("heading", { name: "Sign-in methods", exact: true })
        .waitFor();
      await page
        .getByRole("link", { name: "Delete account", exact: true })
        .waitFor();
      // The card closed when the view opened. Shut, the view leaves the person on its button.
      await page.keyboard.press("Escape");
      await view.waitFor({ state: "hidden" });
      assert.equal(await panel.isVisible(), false);
      await accountTrigger(page).and(page.locator(":focus")).waitFor();
      await openAccount(page);
      // The update row is with the device's own rows in the account panel.
      await panel.getByRole("button", { name: /^This / }).click();
      const update = page.getByRole("link", {
        name: "Check for updates",
        exact: true,
      });
      if (suffix === "Android Stride direct") {
        assert.equal(
          await update.getAttribute("href"),
          new URL("/native/updates", host).href,
        );
        await update.click({ trial: true });
      } else assert.equal(await update.count(), 0);
      // Back to the panel's front, then shut.
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await logo.click();
      await page
        .getByRole("main")
        .getByText("Out", { exact: true })
        .first()
        .waitFor();
      assert.equal(new URL(page.url()).origin, host);
      if (suffix === "iOS Stride") {
        await mockTours(page, host, ["strideIce"]);
        await page.goto(
          publicUrl(
            `/apps/player/schedule?guild=${guildId}&mode=all&day=2026-12-11&view=agenda`,
            url.origin,
          ),
        );
        await offer(page)
          .getByRole("heading", { name: "Find public ice" })
          .waitFor();
        await checkRail(page, 4, offer(page));
        await logo.click();
        await page
          .getByRole("main")
          .getByText("Out", { exact: true })
          .first()
          .waitFor();
        // Keep a real unresolved reply error while editing and rotating.
        state.refuse = "fail";
        await page
          .getByRole("main")
          .getByText("Out", { exact: true })
          .first()
          .tap();
        // Stride asks before a game day spot is given up.
        await page.getByRole("button", { name: /^I.m out$/ }).tap();
        const receipt = page.locator(".toast--error:visible");
        await receipt.waitFor();
        await checkDynamicType(page);
        await checkKeyboardDraft(page, receipt);
      } else assert.equal(await page.locator(".ios-body-size").count(), 0);
      if (suffix === "Android Stride direct") {
        await page.route(`${host}/api/profile-servers**`, (route) =>
          route.fulfill({
            json: {
              servers: [],
              installUrl: "https://discord.com/oauth2/authorize",
            },
          }),
        );
        await page.reload();
        const exit = page.getByRole("button", {
          name: "Sign out",
          exact: true,
        });
        await exit.waitFor();
        assert.equal(
          await page
            .getByRole("link", {
              name: /My profile|Add Sharpen|My apps|Account/,
            })
            .count(),
          0,
        );
        await page.route(`${host}/api/session**`, (route) =>
          route.fulfill({ json: { csrf: "csrf" } }),
        );
        await page.route(`${host}/api/logout**`, (route) =>
          route.fulfill({ json: { ok: true } }),
        );
        const signIn = authUrl(host, "/apps/player");
        await page.route(signIn, (route) =>
          route.fulfill({ contentType: "text/html", body: "Signed out" }),
        );
        await exit.click();
        await page.waitForURL(signIn);
      }
    } finally {
      await context.close();
    }
  }
  await checkTeamless(browser, host, start);
}

/** Without a team there is no Settings door; the account stays in reach. */
async function checkTeamless(browser, host, start) {
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 SharpenNative/1 Android Stride direct",
    viewport: { width: 320, height: 640 },
    reducedMotion: "reduce",
    bypassCSP: true,
  });
  try {
    const page = await context.newPage();
    await page.clock.install({ time: PINNED_NOW * 1000 });
    await fixtureMedia(page);
    await mockPlayer(page, host, {
      meFields: meFields(PINNED_NOW, { teams: [] }),
    });
    await page.goto(start);
    await page.addStyleTag({ content: "html { font-size: 200% }" });
    const panel = await openAccount(page);
    const account = panel.getByRole("link", { name: "Account", exact: true });
    const to = new URL(await account.getAttribute("href"), host);
    assert.equal(to.origin, host);
    assert.equal(to.searchParams.get("side"), "account");
    assert.equal(
      await panel.getByRole("link", { name: "Settings" }).count(),
      0,
    );
    // Large text on a small phone: the corner button clears the number.
    const corner = await panel
      .getByRole("button", { name: /Theme/ })
      .boundingBox();
    const number = await panel.locator(".shell-account__number").boundingBox();
    assert.ok(corner.y + corner.height <= number.y, "Theme over the number");
    await account.click();
    await page
      .getByRole("link", { name: "Delete account", exact: true })
      .waitFor();
  } finally {
    await context.close();
  }
}
