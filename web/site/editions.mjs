import { readFileSync } from "node:fs";
import { marketingMockup } from "./mockup.mjs";
import { renderScene, scenes } from "./scenes.mjs";

const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
export const benchStyles = source("bench.css");
export const palette = source("palette.css");
const rinkStyles = source("rinkside.css");
const paperStyles = source("scenes.css");
const playback = source("playback.js");
const editionStyles = source("editions.css");
const mark = source("../../assets/brand/four-reverse.svg").replace(
  /<\?xml[^>]*>/,
  "",
);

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
    .replace(
      /<!-- motion:(\w+):(art|copy) -->([\s\S]*?)<!-- \/motion -->/g,
      (_, key, part, original) => {
        if (!remake) return original;
        const scene = scenes.find((item) => item.key === key);
        if (!scene) throw new Error(`Unknown homepage scene: ${key}`);
        return part === "art"
          ? renderScene(scene, "rinkside", { anchor: true })
          : scene.rinkside.copy;
      },
    )
    .replace(
      /\/\* motion:styles \*\/([\s\S]*?)\/\* \/motion \*\//,
      (_, original) => (remake ? rinkStyles : original),
    )
    .replace("<!-- motion:playback -->", () =>
      remake ? `<script>${playback}</script>` : "",
    );
}

function page(title, bodyClass, content) {
  const review = bodyClass === "review";
  const mockup = bodyClass === "home-mockup";
  const nav = mockup
    ? '<a href="#game-week">Game week</a><a href="#lineup">Lineup changes</a><a href="#sharpener">Sharpening</a><a class="home-signin" href="{{signin}}">Sign in</a>'
    : review
      ? '<a href="/motion/current">Current homepage</a><a class="primary" href="/motion/homepage">Homepage mockup</a>'
      : '<a href="/signin">Sign in</a><a class="primary" href="{{install}}">Add to Discord</a>';
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, follow"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#0F161C">
<title>${title} · Sharpen</title><link rel="canonical" href="https://sharpen.here/">
<link rel="icon" href="/brand/four-favicon-32.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/big-shoulders-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/public-sans-latin.woff2" as="font" type="font/woff2" crossorigin>
<style>${palette}\n${editionStyles}\n${paperStyles}\n${review || mockup ? rinkStyles + benchStyles : ""}\n${mockup ? source("mockup.css") : ""}</style></head>
<body class="${bodyClass}"><a class="skip" href="#main">Skip to content</a>
<header class="mastbar"><div class="shell"><a class="brandmark" href="${mockup ? "#main" : "/"}" aria-label="Sharpen homepage"><span aria-hidden="true">${mark}</span>Sharpen</a>
<nav aria-label="Main navigation">${nav}</nav></div></header>
<main class="shell" id="main">${content}</main>
<footer class="edition-foot"><div class="shell"><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="mailto:support@sharpen.here">support@sharpen.here</a></div></footer>
<script>${playback}</script>${mockup ? `<script>${source("mockup.js")}</script>` : ""}</body></html>`;
}

export function mockupPage() {
  return page(
    "Hockey team management in Discord",
    "home-mockup",
    marketingMockup(),
  );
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
    <div class="review-title"><h1>Homepage motion review</h1></div>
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
