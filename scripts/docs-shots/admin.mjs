import assert from "node:assert/strict";
import { grindPaths } from "../../web/routes.ts";
import { accountTrigger } from "../account-controls.mjs";
import { chromium } from "../browsers.mjs";
import { openOfficeGroup } from "../office-navigation.mjs";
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
        if (role !== "operator") await accountTrigger(page).waitFor();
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

const onShift = (page) => text(page, "3 of 5 reviewed").waitFor();
const benchPhone = (p) => p.setViewportSize({ width: 390, height: 910 });
const reportsPhone = (p, kind) =>
  kind === "phone" && p.setViewportSize({ width: 390, height: 1000 });
async function changeHollow(page) {
  await button(page, /Kim .*jersey 19/).click();
  await page.getByRole("combobox", { name: "Actual hollow" }).click();
  await page.getByRole("option", { name: '5/8"', exact: true }).click();
  await page.getByRole("spinbutton", { name: "Passes per blade" }).fill("13");
  await text(page, "26 cycles").waitFor();
  await page.getByRole("spinbutton", { name: "Passes per blade" }).blur();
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
  ready: async (p) => {
    await onShift(p);
    await button(p, "Scan label").waitFor();
  },
};

const screens = [
  {
    name: "tour-access",
    only: "desktop",
    path: "/settings",
    setup: async (p) => {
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
    photo: { selector: "dialog.choice-dialog[open]:has(.tour-list)", pad: 0 },
  },
  {
    ...benchTour,
    name: "tour-grind-step",
    act: async (p) => {
      await chooseTour(p, "Find a pair");
      await p.locator('.coach[data-anchor="grind-scan"]').waitFor();
      await button(p, "Next").click();
      await p.locator('.coach[data-anchor="grind-roster-search"]').waitFor();
    },
  },
  {
    name: "overview",
    path: "/dashboard",
    ready: (p) => text(p, "Recent syncs").waitFor(),
    photo: { fit: true },
  },
  {
    name: "menu",
    path: "/dashboard",
    only: "phone",
    role: "manager",
    ready: (p) => text(p, "Recent syncs").waitFor(),
    act: (p) => openOfficeGroup(p, "Server"),
  },
  {
    name: "teams",
    path: "/teams",
    role: "manager",
    ready: (p) => button(p, "Add team").waitFor(),
    act: async (p, kind) => {
      if (kind === "phone") {
        await button(p, "Review 2 for Barn Owls").click();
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
    ready: (p) => pageTitle(p, team.name).waitFor(),
    act: async (p, kind) => {
      if (kind === "phone") await openMenu(p, "Team actions", "History");
    },
    photo: (_, kind) => (kind === "phone" ? {} : { full: true }),
  },
  {
    name: "players",
    path: "/players",
    role: "manager",
    ready: (p) => button(p, "Gus").waitFor(),
    act: async (p) => {
      await button(p, "Add player").click();
      await p.getByLabel("Number", { exact: true }).waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "people",
    path: "/profiles",
    ready: (p) => text(p, "13 members").waitFor(),
    photo: { full: true },
  },
  {
    name: "games",
    path: "/games",
    role: "manager",
    ready: (p) => text(p, "December 2026").waitFor(),
    photo: { fit: true },
  },
  {
    name: "game",
    path: "/games/g-next",
    role: "manager",
    setup: (p, kind) =>
      kind === "phone" && p.setViewportSize({ width: 390, height: 960 }),
    ready: (p) => p.locator(".game-hero").waitFor(),
    act: async (p, kind) => {
      if (kind === "phone") await button(p, "Lineup").click();
      await p.locator(".game-lineup").waitFor();
    },
    photo: (_, kind) => (kind === "phone" ? {} : { full: true }),
  },
  {
    name: "league",
    path: "/league",
    role: "manager",
    ready: (p) => button(p, "Update all").waitFor(),
    act: (p) => openMenu(p, "More actions", "Upload"),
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
      await p.getByRole("link", { name: /Barn Owls · Schedule/ }).click();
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
        await p.getByRole("link", { name: "Event view" }).waitFor();
      } else await button(p, "Import").waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "event",
    path: `/events/${shift.id}`,
    role: "sharpener",
    setup: (p, kind) =>
      kind === "phone" && p.setViewportSize({ width: 414, height: 896 }),
    ready: onShift,
    photo: (_, kind) => (kind === "desktop" ? { full: true } : {}),
    act: async (p, kind) => {
      await openMenu(p, "More actions", "Show slot times");
      await item(p, "Show slot times").click();
      if (kind === "desktop") {
        await button(p, /Rae .*jersey 9/).click();
        await button(p, "Correct outcome").waitFor();
      }
    },
  },
  {
    name: "requests",
    path: "/requests",
    role: "sharpener",
    ready: (p) => button(p, "Fulfill").first().waitFor(),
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
        ? p.setViewportSize({ width: 1440, height: 1220 })
        : benchPhone(p),
    role: "sharpener",
    ready: onShift,
    photo: (_, kind) => (kind === "desktop" ? { full: true } : {}),
    act: async (p, kind) => {
      await button(p, "Scan label").waitFor();
      if (kind === "desktop") {
        await button(p, /Kim .*jersey 19/).click();
        await button(p, "Complete reservation").waitFor();
      }
    },
  },
  {
    name: "scan-result",
    path: "/apps/sharpening",
    role: "sharpener",
    ready: onShift,
    act: changeHollow,
  },
  {
    name: "scan-confirm",
    path: "/apps/sharpening",
    role: "sharpener",
    only: "phone",
    ready: onShift,
    act: async (p) => {
      await changeHollow(p);
      await button(p, "Complete reservation").click();
      await button(p, "Confirm 13 passes").waitFor();
    },
    photo: { selector: ".modal--confirm", pad: 0 },
  },
  {
    name: "grind-schedule",
    path: grindPaths.schedule,
    only: "desktop",
    act: async (p) => {
      await p.getByLabel("Name players see").fill("Before the Winter Classic");
      await p.getByLabel("Date", { exact: true }).fill("2026-12-27");
      await p.getByLabel("Time (PT)", { exact: true }).fill("18:30");
      await p.getByRole("spinbutton", { name: "Slots" }).fill("6");
      await p.getByRole("spinbutton", { name: "Slots" }).blur();
      await text(p, "Bookings close").waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "grind-sessions",
    path: grindPaths.sessions,
    only: "phone",
    ready: (p) => button(p, /Before Northshore, Dec 17/).waitFor(),
  },
  {
    name: "grind-walk-in",
    path: grindPaths.walkIn,
    role: "sharpener",
    only: "phone",
    ready: (p) => button(p, "Scan image").waitFor(),
    photo: { fit: true },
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
    ready: (p) => button(p, "By person").waitFor(),
  },
  {
    name: "open-label",
    path: "/s/0123456789AB",
    setup: (p) => p.setViewportSize({ width: 430, height: 932 }),
    role: "sharpener",
    only: "phone",
    act: async (p) => {
      await p.getByRole("radio", { name: "Event" }).check();
      await p.getByRole("combobox", { name: "Event" }).selectOption(shift.id);
      await p.getByRole("combobox", { name: "Event" }).blur();
      await p
        .getByRole("button", { name: "Open label", disabled: false })
        .waitFor();
    },
    photo: { fit: true },
  },
  {
    name: "enter-code",
    path: grindPaths.walkIn,
    role: "sharpener",
    only: "phone",
    act: async (p) => {
      await button(p, "Enter code").click();
      // Leave focus on the code field, the sheet’s own initial focus target.
      await dialog(p, "Enter code")
        .getByRole("textbox", { name: "Label code or URL" })
        .fill("0123456789AB");
    },
    photo: { selector: "[role=dialog]", pad: 0 },
  },
];
export const run = (kinds) => capturePages(kinds, screens);
