// Build the static download page from the same signed feeds the apps read.
// Use the published edition of the kit, including its scoped styles and fonts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BookOpen, Download, Plus } from "lucide-react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { publicUrl } from "../../src/hosts.ts";
import certificates from "../../src/native-certificates.json" with {
  type: "json",
};
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { buildUi } from "../build-ui.mjs";

const root = resolve(import.meta.dirname, "../..");
const site = resolve(process.argv[2]);
const url = (path) => publicUrl(path, CANONICAL_ORIGIN);
const downloads = "https://vladzaharia.github.io/sharpen/";
const pin = certificates.fdroid.replaceAll(":", "");
assert.match(pin, /^[A-F0-9]{64}$/);
const add = `https://fdroid.link/#${downloads}fdroid/repo?fingerprint=${pin}`;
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
function row(name, role) {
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
    assert.equal(link, downloads + file);
    const bytes = readFileSync(join(site, file));
    assert.equal(bytes.length, size);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256);
  }
  const action = direct ? "Download APK" : "Google Play";
  return h(
    "div",
    { className: "product" },
    h("img", { src: `${slug}.png`, width: 64, height: 64, alt: "" }),
    h(
      "div",
      null,
      h("h2", null, name),
      h(
        "span",
        null,
        versionName,
        direct ? ` · ${Math.ceil(size / 1024)} KB` : "",
      ),
    ),
    h(
      "a",
      {
        className: "button button--primary",
        download: direct || undefined,
        href: direct
          ? file
          : `https://play.google.com/store/apps/details?id=${packageName}`,
        "aria-label": direct
          ? `Download APK for ${name}`
          : `Google Play for ${name}`,
      },
      direct && icon(Download),
      action,
    ),
  );
}
function page(repositoryOnly) {
  const base = repositoryOnly ? "../../" : "";
  const title = repositoryOnly ? "F-Droid" : "Android apps";
  const header = h(
    FrameHeader,
    null,
    h(
      "a",
      { className: "mark", href: url("/") },
      h("img", { src: `${base}favicon.svg`, width: 36, height: 36, alt: "" }),
      "Sharpen",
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
    row("Stride", "player"),
    row("Rally", "gameday"),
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
            ? h("a", { href: base }, "Android apps")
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
writeFileSync(join(site, "index.html"), page(false));
// The generated QR and signed indexes remain unchanged.
writeFileSync(repo("index.html"), page(true));
