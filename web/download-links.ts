import { Globe, Icon, type LucideIconNode } from "lucide-react";
import { type AnchorHTMLAttributes, createElement as h } from "react";
import { APP_NAMES } from "../src/core/app-names.ts";
import {
  DOWNLOADS_URL,
  FDROID_URL,
  TESTFLIGHT,
} from "../src/core/downloads.ts";
import { publicUrl } from "../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";

// Single-color platform artwork for the static site, guide and downloads.
// Credits travel with the SVG without becoming part of a link's text.
const silhouette = (d: string): LucideIconNode[] => [
  ["path", { d, key: "outline", fillRule: "evenodd" }],
];
const propeller: LucideIconNode[] = [
  ["circle", { key: "disc", cx: 12, cy: 12, r: 11.25, opacity: 0.28 }],
  ...[0, 120, 240].map(
    (angle): LucideIconNode => [
      "path",
      {
        key: angle,
        transform: `rotate(${angle} 12 12)`,
        d: "M10.88 10 10 6.5V4.4l.76-2.7Q11 1 12 1t1.24.7L14 4.4v2.1l-.88 3.5Q12.9 10.75 12 10.75T10.88 10Z",
      },
    ],
  ),
];
const marks = {
  ios: {
    nodes: propeller,
    credit: null,
  },
  android: {
    nodes: silhouette(
      "M.5 18.7a11.6 11.6 0 0 1 5.4-8.6L3.95 6.7a1 1 0 0 1 1.8-1L7.8 9.2a11.6 11.6 0 0 1 8.4 0l2.05-3.5a1 1 0 0 1 1.8 1l-1.95 3.4a11.6 11.6 0 0 1 5.4 8.6ZM6 14a1 1.2 34 1 0 1.7 1.15A1 1.2 34 1 0 6 14Zm12 0a1 1.2-34 1 0-1.7 1.15A1 1.2-34 1 0 18 14Z",
    ),
    credit: {
      "data-source":
        "https://developer.android.com/distribute/marketing-tools/brand-guidelines",
      "data-license": "https://creativecommons.org/licenses/by/3.0/",
      "data-credit":
        "The Android robot is reproduced or modified from work created and shared by Google and used according to terms described in the Creative Commons 3.0 Attribution License.",
    },
  },
  fdroid: {
    nodes: silhouette(
      "M1 2a.8.8 0 0 1 1.3-1l2 2.6H19.7l2-2.6A.8.8 0 0 1 23 2l-1.8 2.4q.5.5.5 1.25V8q0 2-2 2H4.3q-2 0-2-2V5.65q0-.75.5-1.25ZM7 5a1.8 1.8 0 1 0 0 3.6A1.8 1.8 0 1 0 7 5Zm10 0a1.8 1.8 0 1 0 0 3.6A1.8 1.8 0 1 0 17 5ZM4.3 11h15.4q2 0 2 2v8q0 2-2 2H4.3q-2 0-2-2v-8q0-2 2-2ZM12 12.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 1 0 0-9.6ZM8.8 16.3a3.3 3.3 0 1 1 0 1.4h1.8a1.6 1.6 0 1 0 0-1.4Z",
    ),
    credit: {
      "data-source": "https://gitlab.com/fdroid/artwork",
      "data-license": "https://creativecommons.org/licenses/by-sa/3.0/",
      "data-credit":
        "F-Droid logo by William Theaker and Robert Martinez, adapted to monochrome.",
    },
  },
};
type Platform = keyof typeof marks;

export function platformMark(platform: Platform) {
  const { nodes, credit } = marks[platform];
  return h(
    Icon,
    {
      iconNode: nodes,
      className: `platform-mark platform-mark--${platform}`,
      size: "1.4em",
      stroke: "none",
      fill: "currentColor",
      "aria-hidden": true,
      focusable: false,
    },
    credit && h("metadata", credit),
  );
}

export function downloadLink(
  platform: Platform,
  label: string,
  props: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className">,
) {
  return h(
    "a",
    {
      className: "button",
      "data-platform": platform,
      "aria-description": platform === "ios" ? "iPhone and iPad" : "Android",
      ...props,
    },
    platformMark(platform),
    label,
  );
}

type App = keyof typeof TESTFLIGHT;
/** Each way onto a phone: what the reader has in hand, then the store. */
const ways = [
  ["ios", "iPhone", "TestFlight", (app: App) => TESTFLIGHT[app]],
  [
    "android",
    "Android",
    "APK",
    (app: App) => `${DOWNLOADS_URL}#${APP_NAMES[app].toLowerCase()}`,
  ],
  ["fdroid", "Android", "F-Droid", () => FDROID_URL],
] as const;

/** Every app opens in a browser; Grind and Front Office have no other way. */
export function openInBrowser(
  app: keyof typeof APP_NAMES,
  {
    button = "button",
    at = (path) => publicUrl(path, CANONICAL_ORIGIN),
  }: { button?: string; at?: (path: string) => string } = {},
) {
  return h(
    "a",
    {
      key: "browser",
      className: button,
      href: at(`/apps/${app}`),
      "aria-label": `Open in browser, ${APP_NAMES[app]}`,
    },
    h(Globe, { size: "1.4em", "aria-hidden": true, focusable: false }),
    h("span", null, "Open in browser"),
  );
}

/**
 * The ways to get an app, the same on the home page and in the guides.
 * `button` is the class of a button there, `outside` what a link to a store
 * carries besides, `at` the address of a path where the page is served.
 * Without `stores` each phone has one button, and no store is named.
 */
export function downloadLinks(
  app: App,
  {
    button = "button",
    outside = () => ({}),
    at = (path) => publicUrl(path, CANONICAL_ORIGIN),
    stores = true,
  }: {
    button?: string;
    outside?: (place: string) => Record<`data-${string}`, string>;
    at?: (path: string) => string;
    stores?: boolean;
  } = {},
) {
  const name = APP_NAMES[app];
  return h(
    "nav",
    { className: "download-links", "aria-label": `Get ${name}` },
    (stores ? ways : ways.slice(0, 2)).map(([platform, device, store, href]) =>
      h(
        "a",
        {
          key: store,
          className: button,
          href: href(app),
          "data-platform": platform,
          "aria-label": `${stores ? `${device} ${store}` : device}, ${name}`,
          ...outside(stores ? store : device),
        },
        platformMark(platform),
        stores
          ? h("span", null, device, " ", h("small", null, store))
          : h("span", null, device),
      ),
    ),
    openInBrowser(app, { button, at }),
  );
}
