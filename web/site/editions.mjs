import { readFileSync } from "node:fs";
import { APP_ACCENT } from "../../src/core/app-names.ts";
import { markSvg } from "./mark.mjs";
import {
  benchStyles,
  playback,
  renderScene,
  rinkStyles,
  scenes,
} from "./scenes.mjs";

const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
export const palette = source("palette.css");
const paperStyles = source("scenes.css");
const jerseyStyles = source("jersey.css");
const editionStyles = source("editions.css");
const mark = markSvg(APP_ACCENT);

const editionPaths = {
  rinkside: "/motion/rinkside",
  sheet: "/motion/game-sheet",
};
const editionNames = { rinkside: "Rinkside", sheet: "Game sheet" };
const chapterNames = [
  "Attendance",
  "Reminders",
  "Quiet hours",
  "Game day",
  "First line",
  "Late scratch",
  "Moved game",
  "Skate labels",
];
const picker = (label, names) => `<label class="scene-picker">${label}
  <select data-picker>${scenes.map((s, i) => `<option value="${s.key}">${names[i]}</option>`).join("")}</select></label>`;
const transport = () => `<div class="transport" data-js>
  <button type="button" data-prev>Previous</button><button type="button" data-next>Next</button>
  <button type="button" data-replay>Replay</button></div>`;

// Named regions let the two editions share the live homepage, including its interactive demos.
export function homepage(source, edition) {
  const remake = edition === "rinkside";
  return source
    .replace(/<!-- scene:(\w+) -->/g, (_, key) =>
      renderScene(
        scenes.find((scene) => scene.key === key),
        edition,
        { anchor: true },
      ),
    )
    .replace(
      /<!-- motion:(\w+):copy -->([\s\S]*?)<!-- \/motion -->/g,
      (_, key, original) =>
        remake
          ? scenes.find((scene) => scene.key === key).rinkside.copy
          : original,
    )
    .replace("/* jersey styles */", () => jerseyStyles)
    .replace("/* bench styles */", () => (remake ? "" : benchStyles))
    .replace("/* rinkside styles */", () => rinkStyles)
    .replace("<body>", remake ? '<body class="rinkside-edition">' : "<body>")
    .replace("<!-- motion:playback -->", () => `<script>${playback}</script>`);
}

function page(title, bodyClass, content) {
  const review = bodyClass === "review";
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, follow"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#0F161C">
<title>${title} · Sharpen</title><link rel="canonical" href="https://sharpen.here/">
<link rel="icon" type="image/png" sizes="16x16" href="/app-icons/launcher/16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/app-icons/launcher/32.png">
<link rel="icon" type="image/svg+xml" sizes="any" href="/app-icons/launcher/favicon.svg">
<link rel="apple-touch-icon" sizes="180x180" href="/app-icons/launcher/180.png">
<link rel="preload" href="/fonts/big-shoulders-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/public-sans-latin.woff2" as="font" type="font/woff2" crossorigin>
<style>${palette}\n${editionStyles}\n${jerseyStyles}\n${paperStyles}\n${review ? rinkStyles : ""}</style></head>
<body class="${bodyClass}"><a class="skip" href="#main">Skip to content</a>
<header class="mastbar"><div class="shell"><a class="brandmark" href="/" aria-label="Sharpen homepage"><span aria-hidden="true">${mark}</span>Sharpen</a>
<nav aria-label="Main navigation">${review ? '<a href="/motion/current">Current homepage</a>' : '<a href="/signin">Sign in</a><a class="primary" href="{{install}}">Add to Discord</a>'}</nav></div></header>
<main class="shell" id="main">${content}</main>
<footer class="edition-foot"><div class="shell"><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="mailto:support@sharpen.here">support@sharpen.here</a></div></footer>
<script>${playback}</script></body></html>`;
}

export function reviewPage() {
  const panels = scenes
    .map((s) => {
      const takes = ["rinkside", "sheet"]
        .map((edition) => {
          const { title, copy } = s[edition];
          const name = editionNames[edition];
          return `<article class="take" data-take="${edition}"><header><h2>${name}</h2>
        <a href="${editionPaths[edition]}#${s.key}" aria-label="Open the ${name} homepage at this scene">Open homepage</a></header>
        ${renderScene(s, edition)}
        <h3>${title}</h3><p>${copy}</p></article>`;
        })
        .join("");
      return `<section class="pair" data-panel="${s.key}" id="${s.key}" aria-label="${s.name}">${takes}</section>`;
    })
    .join("");
  return page(
    "Homepage motion review",
    "review",
    `
    <div class="review-title"><h1>Homepage motion review</h1><a href="/motion/hone#hone">Hone napkins</a></div>
    <div class="review-tools" data-js>${picker(
      "Scene",
      scenes.map((s) => s.name),
    )}
      <span class="page-count" data-count></span>${transport()}
      <div class="take-switch" role="group" aria-label="Version">
        <button type="button" data-version="rinkside" aria-pressed="true">Rinkside</button>
        <button type="button" data-version="sheet" aria-pressed="false">Game sheet</button>
      </div>
    </div><div class="panels">${panels}</div>
    <p class="sr" role="status" data-announcement></p>`,
  );
}

export function sheetPage() {
  const contents = scenes
    .map(
      (s, i) =>
        `<a data-chapter="${s.key}" href="#${s.key}">${chapterNames[i]}</a>`,
    )
    .join("");
  const articles = scenes
    .map(
      (s) => `<article class="spread" data-panel="${s.key}" id="${s.key}">
    ${renderScene(s, "sheet")}<div class="letterpress"><h2>${s.sheet.title}</h2><p>${s.sheet.copy}</p></div>
    </article>`,
    )
    .join("");
  return page(
    "Thursday’s game sheet",
    "sheet-edition",
    `
    <div class="program-title"><h1>Thursday’s <br>game sheet</h1>
      <div><h2>Ice Owls vs Northshore</h2>
      <p>Follow an example game. Sharpen takes attendance in Discord, helps Captains set the lines and gets the details to every player.</p></div></div>
    <div class="program"><nav class="chapters" aria-label="Game week">${contents}</nav>
      <div class="reader"><div class="reader-tools" data-js>
        ${picker("Game week", chapterNames)}<span class="page-count" data-count></span>${transport()}</div>
        ${articles}</div></div>
    <div class="install-row"><div><h2>Start with your next game</h2>
      <p>Free for your team. You’ll need Manage Server to add Sharpen.</p></div><a class="primary" href="{{install}}">Add to Discord</a></div>
    <p class="sr" role="status" data-announcement></p>`,
  );
}
