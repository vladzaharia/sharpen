import type { HostRole } from "../hosts.ts";
import {
  APP_BACKGROUND,
  APP_NAMES,
  APP_THEME,
  type Product,
} from "./app-names.ts";
import { startupImages } from "./app-startup.ts";

// The shared /apps prefix is also home to Stride, Rally and Grind. A manifest
// scope matches by prefix, so the pinned chooser needs a path of its own.
export const PINNED_HOME = "/apps/home";
// A signed-in visit to /signin on a shared host follows the app routing rule.
export const PINNED_ACCOUNT = "/account";
// Both installed apps accept account forms only on the existing Auth page.
export const DELETE_ACCOUNT = "/signin?delete=account";
export const DELETION_REQUESTS = "/platform/deletions";
export const REPORT_ABUSE = "/signin?report=abuse";
export const USER_REPORTS = "/platform/reports";
export const PRODUCT_NAMES = {
  ...APP_NAMES,
  launcher: "Sharpen Home",
  auth: "Sharpen Auth",
} as const;

export function productForHost(role: HostRole | null): Product | undefined {
  if (role === "admin") return "dashboard";
  if (role === "home") return "launcher";
  if (
    role === "player" ||
    role === "gameday" ||
    role === "sharpening" ||
    role === "auth"
  )
    return role;
}

export const installFor = (id: Product) => ({
  name: PRODUCT_NAMES[id],
  shortName: PRODUCT_NAMES[id],
  icons: `/app-icons/${id}`,
  themeColor: APP_THEME,
  backgroundColor: APP_BACKGROUND,
});

export const manifestPath = (id: Product, hosted: boolean) =>
  hosted ? "/manifest.webmanifest" : `/apps/${id}/manifest.webmanifest`;

/** Only public product constants belong in tab and installation metadata. */
export function productHead(id: Product, hosted?: boolean) {
  const { shortName, icons } = installFor(id);
  const tabs = [
    `<link rel="icon" type="image/png" sizes="16x16" href="${icons}/16.png">`,
    `<link rel="icon" type="image/png" sizes="32x32" href="${icons}/32.png">`,
    `<link rel="icon" type="image/svg+xml" sizes="any" href="${icons}/favicon.svg">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${icons}/180.png">`,
  ].join("");
  if (hosted === undefined) return tabs;
  const title = shortName.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return (
    tabs +
    [
      `<link rel="manifest" href="${manifestPath(id, hosted)}">`,
      `<meta name="apple-mobile-web-app-title" content="${title}">`,
      '<meta name="mobile-web-app-capable" content="yes">',
      '<meta name="apple-mobile-web-app-capable" content="yes">',
      // Keep the default iOS status bar. Translucent bars can reserve the
      // status height twice and leave a gap below an installed app.
      ...startupImages.map(
        ({ file, media }) =>
          `<link rel="apple-touch-startup-image" media="${media}" href="${icons}/startup/${file}">`,
      ),
    ].join("")
  );
}
