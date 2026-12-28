import assert from "node:assert/strict";
import { grindPaths } from "../../web/routes.ts";
import { chromium } from "../browsers.mjs";
import { chooseTour, mockTours } from "../tours/harness.mjs";
import { installAdmin, shift, team } from "./admin-mock.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinnedMs,
  wanted,
} from "./common.mjs";

export const button = (page, name) =>
  page.getByRole("button", { name, exact: true });
export const item = (page, name) =>
  page.getByRole("menuitem", { name, exact: true });
export const dialog = (page, name) =>
  page.getByRole("dialog", { name, exact: true });
export const text = (page, value) =>
  page.getByText(value, { exact: true }).first();
export const pageTitle = (page, name) =>
  page.getByRole("heading", { name, exact: true, level: 1 });
export const openMenu = async (page, name, choice) => {
  await button(page, name).click();
  await item(page, choice).waitFor();
};

/** The task at the side: a column on a wide screen, a sheet on a phone. */
export const panel = {
  selector: ':is(aside[aria-label="Details"], [role=dialog]):visible',
  pad: 0,
  fit: true,
};

/** One fresh login per photo. Wait for the intended action after redirects. */
export async function capturePages(kinds, screens) {
  const selected = screens.flatMap((screen) =>
    kinds
      .map((kind) => ({
        ...screen,
        kind,
        file: screen.file ?? `admin-${screen.name}-${kind}`,
      }))
      .filter(
        ({ kind, file }) =>
          (!screen.only || screen.only === kind) &&
          (!process.env.DOCS_ADMIN_ONLY ||
            process.env.DOCS_ADMIN_ONLY === screen.name) &&
          wanted(file),
      ),
  );
  if (!selected.length) return;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const {
      file,
      path,
      kind,
      role,
      setup,
      ready,
      act,
      photo,
    } of selected) {
      const context = await browser.newContext(contextOptions(kind));
      try {
        await context.clock.install({ time: pinnedMs });
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        const issues = [];
        page.on("pageerror", (error) => issues.push(error.message));
        page.on("response", (response) => {
          if (response.status() >= 400)
            issues.push(
              `${response.status()} ${new URL(response.url()).pathname}`,
            );
        });
        const url = new URL(path, origin);
        if (role !== "operator") {
          await installAdmin(page, origin, role);
          url.searchParams.set("guild", guildId);
        }
        await setup?.(page, kind);
        await page.goto(url.href, { waitUntil: "domcontentloaded" });
        // A sheet hides the header from the accessibility tree on a phone.
        if (role !== "operator")
          await page
            .getByRole("button", { name: /^My account/, includeHidden: true })
            .first()
            .waitFor({ state: "attached" });
        await ready?.(page, kind);
        await act?.(page, kind);
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(
            [...document.images]
              .filter((img) => img.getBoundingClientRect().width > 0)
              .map((img) => img.decode()),
          );
        });
        assert.deepEqual(issues, [], file);
        await capture(
          page,
          file,
          typeof photo === "function" ? await photo(page, kind) : photo,
        );
        assert.deepEqual(issues, [], file);
      } catch (error) {
        throw new Error(`${file}: ${error.message}`, { cause: error });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

const onShift = (page) => button(page, /^Sharpened/).waitFor();
const benchPhone = (p) => p.setViewportSize({ width: 390, height: 910 });
const reportsPhone = (p, kind) =>
  kind === "phone" && p.setViewportSize({ width: 390, height: 1000 });
async function changeHollow(page) {
  await button(page, "Change hollow").click();
  await page
    .getByRole("dialog", { name: /’s hollow$/ })
    .getByRole("button", { name: "5/8″", exact: true })
    .click();
  await button(page, "One pass more").click();
  await button(page, "One pass more").click();
  await button(page, "Sharpened at 5/8″").waitFor();
  // The presses moved the page: the next pair's number stands whole again.
  await page.evaluate(() => scrollTo(0, 0));
}
const benchTour = {
  path: "/apps/sharpening",
  role: "sharpener",
  only: "phone",
  setup: async (p) => {
    await benchPhone(p);
    await mockTours(p, origin, [
      "grindPair",
      "grindHollow",
      "grindFinish",
      "grindReceipt",
    ]);
  },
  ready: onShift,
};

const screens = [
  {
    name: "tour-access",
    path: "/settings",
    setup: async (p, kind) => {
      if (kind === "desktop")
        await p.setViewportSize({ width: 1440, height: 1200 });
      await mockTours(p, origin, ["officeAccess", "officeIce"]);
    },
    photo: { fit: true },
    ready: (p) => dialog(p, "Check server access").waitFor(),
    act: async (p) => {
      await button(p, "Start tour").click();
      await button(p, "Next").click();
      await p.locator('.coach[data-anchor="office-server-roles"]').waitFor();
    },
  },
  {
    ...benchTour,
    name: "tour-grind-list",
    act: async (p) => {
      const picker = await chooseTour(p);
      await button(picker, "Finish a pair").waitFor();
    },
    photo: { selector: ".tour-guides", pad: 0 },
  },
  {
    ...benchTour,
    name: "tour-grind-step",
    act: async (p) => {
      // Tall enough that the step does not move the page to show its row.
      await p.setViewportSize({ width: 390, height: 1010 });
      await chooseTour(p, "Find a pair");
      await p.locator(".coach").waitFor();
      await button(p, "Next").click();
      await p.locator('.coach[data-anchor="grind-up-next"]').waitFor();
    },
  },
  {
    name: "overview",
    path: "/dashboard",
    ready: (p) => p.getByRole("heading", { name: "This week" }).waitFor(),
    photo: { fit: true },
  },
  {
    name: "menu",
    path: "/dashboard",
    only: "phone",
    role: "manager",
    ready: (p) => p.getByRole("heading", { name: "This week" }).waitFor(),
    act: async (p) => {
      await button(p, "Everything").click();
      await p.getByRole("link", { name: "Rulebook", exact: true }).waitFor();
    },
  },
  {
    name: "teams",
    path: "/teams",
    role: "manager",
    ready: (p) => button(p, "Add team").waitFor(),
    act: async (p, kind) => {
      if (kind === "phone") {
        await button(p, "Review 2 links for Barn Owls").click();
        await dialog(p, "Link Barn Owls?").waitFor();
      }
    },
    photo: (_, kind) =>
      kind === "phone" ? { selector: "[role=dialog]", pad: 0 } : { fit: true },
  },
  {
    name: "team",
    path: `/teams/${team.id}`,
    role: "manager",
    ready: (p) => button(p, "Name, logo and jerseys").waitFor(),
    photo: (_, kind) => (kind === "phone" ? {} : { fit: true }),
  },
  {
    name: "players",
    path: "/players",
    role: "manager",
    ready: (p) => button(p, "Reed").waitFor(),
    act: async (p) => {
      await button(p, "Add player").click();
      await p.getByRole("combobox", { name: "Team" }).click();
      await p.getByRole("option", { name: "Ice Owls", exact: true }).click();
      await p.getByLabel("Name", { exact: true }).fill("Goldberg");
      await p.getByLabel("Number", { exact: true }).fill("33");
      await p.getByLabel("Number", { exact: true }).blur();
    },
    photo: { fit: true },
  },
  {
    name: "people",
    path: "/profiles",
    ready: (p) => p.getByRole("table", { name: "People" }).waitFor(),
    // A full page would set the phone's tab bar across the middle of the list.
    photo: (_, kind) => (kind === "phone" ? {} : { full: true }),
  },
  {
    name: "games",
    path: "/games",
    role: "manager",
    ready: (p) => p.getByRole("table", { name: "Games" }).waitFor(),
    photo: { fit: true },
  },
  {
    name: "game",
    path: "/games/g-next",
    role: "manager",
    only: "phone",
    setup: (p) => p.setViewportSize({ width: 390, height: 1140 }),
    ready: (p) => button(p, "Lineup").waitFor(),
    act: async (p) => {
      await button(p, "Lineup").click();
      await p.getByRole("list", { name: "Goalies" }).waitFor();
    },
  },
  {
    name: "game-answers",
    path: "/games/g-next",
    role: "manager",
    only: "phone",
    setup: (p) => p.setViewportSize({ width: 390, height: 1140 }),
    ready: (p) => button(p, "Lineup").waitFor(),
    // No ring round the address the sheet opens on.
    act: (p) => p.evaluate(() => document.activeElement?.blur()),
    photo: { selector: "[role=dialog]", fit: true, pad: 0 },
  },
  {
    name: "league",
    path: "/league",
    role: "manager",
    ready: (p) => button(p, "Sync all").waitFor(),
    act: (p) => openMenu(p, "More", "Add from a file"),
    photo: { fit: true },
  },
  {
    name: "settings",
    path: "/settings",
    setup: (p, kind) =>
      kind === "desktop" && p.setViewportSize({ width: 1440, height: 1180 }),
    ready: (p) => p.getByRole("switch", { name: "Teams" }).waitFor(),
    photo: { fit: true },
  },
  {
    name: "sync",
    path: "/sync-history",
    act: async (p) => {
      await button(p, "Barn Owls").click();
      await p.getByRole("list", { name: "Attempts" }).waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "reports",
    path: "/sessions?view=reports",
    setup: reportsPhone,
    ready: (p) => button(p, "Export CSV").waitFor(),
    photo: { fit: true },
  },
  {
    name: "sessions",
    path: "/sessions",
    ready: (p) => text(p, shift.description).waitFor(),
    act: async (p, kind) => {
      if (kind === "desktop") {
        await text(p, "Friday skills class").click();
        await p.getByRole("link", { name: "Open session" }).waitFor();
      } else await button(p, "Session tools").waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "event",
    path: `/events/${shift.id}`,
    role: "sharpener",
    setup: (p, kind) =>
      kind === "phone" && p.setViewportSize({ width: 414, height: 896 }),
    ready: (p) => p.getByRole("link", { name: /^Germaine, / }).waitFor(),
    photo: (_, kind) => (kind === "desktop" ? { full: true } : {}),
    act: async (p, kind) => {
      if (kind === "desktop") {
        await p.getByRole("link", { name: /^Germaine, / }).click();
        await button(p, "Correct").waitFor();
      }
    },
  },
  {
    name: "requests",
    path: "/requests",
    role: "sharpener",
    ready: (p) =>
      button(p, /^Offer /)
        .first()
        .waitFor(),
    photo: { fit: true },
  },
  {
    name: "hollows",
    path: "/hollows",
    role: "sharpener",
    ready: (p) => button(p, "Record usage").waitFor(),
    photo: { fit: true },
  },
  {
    name: "labels",
    path: "/labels",
    role: "sharpener",
    ready: (p) => text(p, "0123456789AB").waitFor(),
    photo: { fit: true },
  },
  {
    name: "scan",
    path: "/apps/sharpening",
    setup: (p, kind) =>
      kind === "desktop"
        ? p.setViewportSize({ width: 1440, height: 1080 })
        : benchPhone(p),
    role: "sharpener",
    ready: onShift,
  },
  {
    name: "scan-result",
    path: "/apps/sharpening",
    role: "sharpener",
    ready: onShift,
    act: changeHollow,
  },
  {
    name: "grind-schedule",
    path: grindPaths.schedule,
    only: "desktop",
    act: async (p) => {
      await p.getByLabel("Name players see").fill("Before the Winter Classic");
      await p.getByLabel("Date", { exact: true }).fill("2026-12-27");
      await p.getByLabel("Time", { exact: true }).fill("18:30");
      const slots = p.getByRole("textbox", { name: "Slots" });
      await slots.fill("6");
      await slots.blur();
    },
    photo: { fit: true },
  },
  {
    name: "grind-sessions",
    path: grindPaths.sessions,
    only: "phone",
    ready: (p) => p.getByRole("heading", { name: "Sessions" }).waitFor(),
  },
  {
    name: "grind-walk-in",
    path: grindPaths.walkIn,
    role: "sharpener",
    only: "phone",
    ready: (p) => button(p, "By name").waitFor(),
  },
  {
    name: "grind-hollows",
    path: grindPaths.hollows,
    role: "sharpener",
    only: "phone",
    ready: (p) => button(p, "Record usage").waitFor(),
  },
  {
    name: "grind-reports",
    path: grindPaths.reports,
    setup: reportsPhone,
    role: "sharpener",
    only: "phone",
    ready: (p) => p.getByRole("radio", { name: "By person" }).waitFor(),
  },
  {
    name: "open-label",
    path: "/s/0123456789AB",
    setup: (p) => p.setViewportSize({ width: 430, height: 932 }),
    role: "sharpener",
    only: "phone",
    ready: (p) =>
      p.getByRole("button", { name: "Open label", disabled: false }).waitFor(),
  },
  {
    name: "enter-code",
    path: grindPaths.walkIn,
    role: "sharpener",
    only: "phone",
    act: async (p) => {
      await button(p, "Code").click();
      await item(p, "Enter code").click();
      // Leave focus on the code field, the sheet’s own initial focus target.
      await dialog(p, "Enter code")
        .getByRole("textbox", { name: "Label code or URL" })
        .fill("0123456789AB");
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
];
export const run = (kinds) => capturePages(kinds, screens);
