// Build the static download page from the same signed feeds the apps read.
// Use the published edition of the kit, including its scoped styles and fonts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BookOpen, Plus } from "lucide-react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { APP_NAMES } from "../../src/core/app-names.ts";
import {
  DOWNLOADS_URL,
  FDROID_URL,
  TESTFLIGHT,
} from "../../src/core/downloads.ts";
import { publicUrl } from "../../src/hosts.ts";
import certificates from "../../src/native-certificates.json" with {
  type: "json",
};
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { buildUi } from "../build-ui.mjs";

const root = resolve(import.meta.dirname, "../..");
const site = resolve(process.argv[2]);
const url = (path) => publicUrl(path, CANONICAL_ORIGIN);
const pin = certificates.fdroid.replaceAll(":", "");
assert.match(pin, /^[A-F0-9]{64}$/);
const add = `https://fdroid.link/#${FDROID_URL.slice(0, -1)}?fingerprint=${pin}`;
const repo = (file) => join(site, "fdroid/repo", file);
assert(readFileSync(repo("index.html"), "utf8").includes(`href="${add}"`));
const { directory, css } = await buildUi();
const { Frame, FrameHeader, FramePage, Panel } = await import(
  join(directory, "dist/index.js")
);
cpSync(join(directory, "fonts"), join(site, "fonts"), { recursive: true });
writeFileSync(join(site, "styles.css"), css);
copyFileSync(
  join(import.meta.dirname, "downloads.css"),
  join(site, "downloads.css"),
);
function asset(role, file, name) {
  copyFileSync(join(root, "public/app-icons", role, file), join(site, name));
}
asset("launcher", "favicon.svg", "favicon.svg");
const icon = (element) => h(element, { size: 18, "aria-hidden": true });
function row(role) {
  const name = APP_NAMES[role];
  const slug = name.toLowerCase();
  asset(role, "192.png", `${slug}.png`);
  const {
    packageName,
    versionCode,
    versionName,
    channel,
    url: link,
    size,
    sha256,
  } = JSON.parse(readFileSync(join(site, "android", `${slug}.json`), "utf8"));
  assert.equal(packageName, `here.sharpen.${slug}`);
  assert.match(versionName, /^\d+\.\d+\.\d+$/);
  assert(Number.isSafeInteger(versionCode) && versionCode > 0);
  assert(["direct", "play"].includes(channel));
  const file = `android/${slug}-${versionCode}.apk`;
  const direct = channel === "direct";
  if (direct) {
    assert.equal(link, DOWNLOADS_URL + file);
    const bytes = readFileSync(join(site, file));
    assert.equal(bytes.length, size);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256);
  }
  return h(
    "section",
    { className: "product", "aria-labelledby": `${slug}-title` },
    h("img", { src: `${slug}.png`, width: 64, height: 64, alt: "" }),
    h(
      "div",
      null,
      h("h2", { id: `${slug}-title` }, name),
      h(
        "span",
        null,
        direct
          ? `APK ${versionName} (${Math.ceil(size / 1024)}\u00a0KB)`
          : versionName,
      ),
    ),
    h(
      "div",
      { className: "downloads" },
      h(
        "a",
        {
          className: "button button--secondary",
          href: TESTFLIGHT[role],
          "aria-label": `TestFlight for ${name}`,
        },
        "TestFlight",
      ),
      h(
        "a",
        {
          className: "button button--secondary",
          id: slug,
          download: direct || undefined,
          href: direct
            ? file
            : `https://play.google.com/store/apps/details?id=${packageName}`,
          "aria-label": direct
            ? `Download APK for ${name}`
            : `Google Play for ${name}`,
        },
        direct ? "APK" : "Google Play",
      ),
    ),
  );
}
function page(repositoryOnly) {
  const base = repositoryOnly ? "../../" : "";
  const title = repositoryOnly ? "F-Droid" : "Mobile apps";
  const header = h(
    FrameHeader,
    null,
    h(
      "a",
      { className: "mark", href: url("/"), "aria-label": "Sharpen" },
      h("img", { src: `${base}favicon.svg`, width: 36, height: 36, alt: "" }),
      h("span", null, "Sharpen"),
    ),
    h(
      "a",
      { className: "button button--quiet", href: url("/docs/start/apps") },
      icon(BookOpen),
      "Guide",
    ),
  );
  const choices = h(
    Panel,
    { className: "products" },
    row("player"),
    row("gameday"),
  );
  const repository = h(
    "section",
    { className: "repository" },
    h(
      "div",
      null,
      h("h2", null, repositoryOnly ? "Stride and Rally" : "F-Droid"),
      h(
        "a",
        {
          className: repositoryOnly
            ? "button button--primary"
            : "button button--secondary",
          href: add,
        },
        icon(Plus),
        "Add repository",
      ),
    ),
    h("img", {
      width: 156,
      height: 156,
      src: `${base}fdroid/repo/index.png`,
      alt: "Scan to add Sharpen to F-Droid",
    }),
  );
  const app = h(
    Frame,
    { header, label: "Sharpen downloads" },
    h(
      FramePage,
      null,
      h(
        "div",
        { className: "app-content" },
        h("h1", null, title),
        !repositoryOnly && choices,
        repository,
        h(
          "footer",
          null,
          repositoryOnly
            ? h("a", { href: base }, "Mobile apps")
            : h(
                "a",
                { href: "android/SHA256SUMS", download: true },
                "SHA-256 checksums",
              ),
          h("a", { href: url("/privacy") }, "Privacy policy"),
        ),
      ),
    ),
  );
  const doc = h(
    "html",
    { lang: "en", "data-sharpen-ui": "" },
    h(
      "head",
      null,
      h("meta", { charSet: "utf-8" }),
      h("meta", {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      }),
      h("meta", { name: "referrer", content: "no-referrer" }),
      h("meta", {
        httpEquiv: "Content-Security-Policy",
        content:
          "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'",
      }),
      h("title", null, `${title} · Sharpen`),
      h("link", {
        rel: "icon",
        href: `${base}favicon.svg`,
        type: "image/svg+xml",
      }),
      h("link", { rel: "stylesheet", href: `${base}styles.css` }),
      h("link", { rel: "stylesheet", href: `${base}downloads.css` }),
    ),
    h("body", null, app),
  );
  return `<!doctype html>${renderToStaticMarkup(doc)}\n`;
}
const home = page(false);
for (const link of Object.values(TESTFLIGHT)) {
  assert(home.includes(`href="${link}"`));
}
writeFileSync(join(site, "index.html"), home);
// The generated QR and signed indexes remain unchanged.
writeFileSync(repo("index.html"), page(true));
