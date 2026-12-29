// Every link, button, tab and field a team without games is shown can be pressed where it is drawn:
// after scrolling to it, its centre and the points near its four corners answer with the control
// itself. Also: nothing is wider than the window. WebKit and Chromium, five widths, two heights,
// and doubled text on a phone and a desktop. The bar's words can be read on the paint behind them.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { chromium, webkit } from "./browsers.mjs";
import {
  emptyRally,
  emptyStride,
  honeRead,
  PINNED_NOW,
  viewer,
} from "./empty-team-fixture.mjs";
import { keepFailure } from "./failed-page.mjs";
import { awayGame, jerseys } from "./hone-desk-fixture.mjs";
import { iceCatalog } from "./hone-ice-fixture.mjs";
import { planRead } from "./hone-plan-read.mjs";
import { honePrivacy } from "./hone-privacy-fixture.mjs";
import { mockAccount } from "./my-sign-in-check.mjs";
import { officeReads, operatorReads } from "./office-fixture.mjs";
import { officePaths, operatorPaths } from "./office-pages.mjs";
import {
  gamesPayload,
  guildId,
  homePayload,
  mePayload,
  seasons,
} from "./player-checks/fixture.mjs";
import { goalsPayload } from "./season-goals-fixture.mjs";
import { staffProfile } from "./staff-fixture.mjs";

const origin =
  process.env.SHARPEN_PREVIEW_URL ??
  process.env.BROWSER_URL ??
  "http://127.0.0.1:8787";
const only = process.env.REACH_ONLY;
const shots = [
  ...[390, 820, 1100, 1440, 1920].flatMap((width) =>
    [700, 1000].map((height) => ({ width, height, text: 1 })),
  ),
  { width: 390, height: 700, text: 2 },
  { width: 1440, height: 1000, text: 2 },
];

const narrow = [
  { width: 320, height: 700, text: 1 },
  { width: 320, height: 700, text: 2 },
];

const stride = [
  "",
  "/schedule",
  "/games",
  "/games?segment=results",
  "/games?segment=leaders",
  "/sharpening",
  "/rules",
  "/rules?topic=signals",
  "/blocked",
  "/settings",
  "/hone",
  "/hone?section=findings",
  "/hone?section=coaching",
  "/hone?section=focus",
  "/hone?section=scrimmages",
  "/hone?section=watch",
  "/hone?section=ice",
  "/hone?section=privacy",
  "/players/p1",
  "/me",
  // What opens beside Next.
  "?side=credits",
  "?side=account",
  "?side=messages",
].map((path) => ({ app: "stride", path: `/apps/player${path}` }));
const rally = [
  "",
  "/team/calendar",
  "/team/rules",
  "/team/rules?topic=signals",
  "/team/players",
  "/team/subs",
  "/team/blocked",
  "/team/settings",
  "/team/discipline",
  "/team/hone",
  "/team/hone?section=findings",
  "/team/hone?section=team",
  "/team/hone?section=coaching",
  "/team/hone?section=focus",
  "/team/hone?section=scrimmages",
  "/team/hone?section=watch",
  "/team/hone?section=ice",
  "/team/hone?section=video",
  "/team/hone?section=privacy",
].map((path) => ({ app: "rally", path: `/apps/gameday${path}` }));
const home = ["/apps", "/apps/me", "/apps?side=account"].map((path) => ({
  app: "home",
  path: `${path}${path.includes("?") ? "&" : "?"}from=app&guild=${guildId}`,
}));
const office = officePaths.map(([, path]) => ({ app: "office", path }));
// The plan, what is shared and, once there is a plan, the session running from it. The running
// session is started from the plan and stays in the tab, so it is the last.
const training = (app, state) => ({
  app,
  ahead: false,
  plan: state,
  places: [
    "plan",
    "shared",
    ...(app === "stride" ? ["away&detail=routines"] : []),
    ...(state === "full" ? ["plan!run"] : []),
  ]
    .map(
      (section) =>
        `${app === "rally" ? "/apps/gameday/team" : "/apps/player"}/hone?section=${section}`,
    )
    .filter((path) => !only || path.includes(only)),
});
// Open ice with a session to ask for, one to match and one reviewed.
const sessions = (app) => ({
  app,
  ahead: false,
  ice: true,
  places: iceCatalog()
    .catalog.events.map(
      ({ id }) =>
        `${app === "rally" ? "/apps/gameday/team" : "/apps/player"}/hone?section=ice&detail=${id}`,
    )
    .filter((path) => !only || path.includes(only)),
});
// A team's season goals: three on the ice, and none yet.
const seasonGoals = (app, goals) => ({
  app,
  ahead: false,
  goals,
  places: [
    app === "rally"
      ? "/apps/gameday/team/goals"
      : `/apps/player/profile?view=goals&team=${honeRead.team}`,
  ].filter((path) => !only || path.includes(only)),
});
// Every page of Grind, for a sharpener who may also schedule.
const grindGuild = "100000000000000002";
const grindSession = "100000000000000020";
const grind = [
  "",
  `/history?event=${grindSession}`,
  "/sessions",
  "/schedule",
  "/import",
  "/labels",
  "/requests",
  "/hollows",
  "/reports",
  "/walk-in",
  "?scan=find",
].map(
  (path) =>
    `/apps/sharpening${path}${path.includes("?") ? "&" : "?"}guild=${grindGuild}`,
);

/** One session tonight with two pairs booked, one of them done, and a batch of labels. */
async function grindReads(page) {
  const dashboard = JSON.parse(
    await readFile(
      new URL("../test/fixtures/dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  const grants = {
    administrator: false,
    operator: true,
    manager: false,
    scheduler: true,
  };
  const session = {
    id: grindSession,
    description: "Saturday skate",
    startsAt: PINNED_NOW - 60,
    endsAt: PINNED_NOW + 3600,
    timeZone: "America/Los_Angeles",
  };
  const skaters = [
    ["Germaine", "00"],
    ["Nat", "41"],
  ].map(([name, number], index) => ({
    user_id: `10000000000000011${index}`,
    name,
    number,
    slot: 3 + index,
    hollow_id: "radius-1_2",
    hollow_change: 0,
    completed_at: index ? PINNED_NOW * 1000 : null,
    outcome: index ? "sharpened" : null,
    session_id: session.id,
    description: session.description,
    session_starts_at: session.startsAt,
    starts_at: session.startsAt + (3 + index) * 300,
  }));
  const reads = {
    "/api/dashboard": dashboard,
    "/api/servers": {
      servers: [{ id: grindGuild, name: "North Shore", ...grants }],
    },
    "/api/apps": {
      apps: [{ id: "sharpening", servers: [{ guildId: grindGuild }] }],
    },
    "/api/tours": { progress: {}, available: [], csrf: dashboard.csrf },
    "/api/sharpening-events": {
      operatorId: "100000000000000010",
      timeZone: session.timeZone,
      events: [session],
    },
    "/api/event-roster": {
      ...session,
      slotMinutes: 5,
      capacity: 8,
      workOpen: true,
      status: "scheduled",
      offers: { sent: 0, reserved: 0, open: 0 },
      reservations: skaters,
      walkups: [],
      walkIns: [],
      order: [skaters[0].user_id],
    },
    "/api/labels": {
      csrf: dashboard.csrf,
      timeZone: session.timeZone,
      labels: [],
      total: 0,
      batches: [
        { batch_id: "winter", created_at: PINNED_NOW * 1000, count: 30 },
      ],
    },
    "/api/profiles": { profiles: [], total: 0 },
    "/api/sharpening-counts": { toGo: 1, requests: dashboard.requests.length },
    "/api/report": {
      hollows: dashboard.hollows.map(({ id, reserved, completed }) => ({
        id,
        reserved,
        completed,
      })),
      people: dashboard.people,
      completed: dashboard.stats.completed,
    },
  };
  await page.route(
    (url) => url.origin === origin && url.pathname in reads,
    (route) =>
      route.fulfill({ json: reads[new URL(route.request().url()).pathname] }),
  );
  await page.route(`${origin}/api/profile?**`, (route) =>
    staffProfile(route, ["sharpening"], grants),
  );
}

const aheadOnly = [
  { app: "stride", path: "/apps/player/games/u1" },
  ...["game", "lineup", "roll", "after"].map((tab) => ({
    app: "rally",
    path: `/apps/gameday/g1?tab=${tab}`,
  })),
];

/** Runs in the page: the controls that something else answers for. */
function blocked() {
  const found = [];
  /** Points that could not be put in the window, so that nothing can be said about them. */
  const untested = [];
  const name = (el) =>
    !el
      ? "nothing"
      : `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")} "${(el.getAttribute("aria-label") || el.labels?.[0]?.textContent || el.textContent || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 32)}"`;
  const controls = document.querySelectorAll(
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="tab"], [role="button"], [role="link"]',
  );
  // Behind an open sheet or dialog the page waits: only what is in front is asked for.
  const front = [
    ...document.querySelectorAll('dialog:modal, [aria-modal="true"], .sheet'),
  ]
    .filter((el) => el.checkVisibility())
    .at(-1);
  // A cut or tilted control has no corners where its box has them: the ground shows there.
  const shaped = (el, hit) => {
    // The ancestor that was hit counts too: its own lean leaves the corner outside the control.
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (
        style.clipPath !== "none" ||
        style.transform !== "none" ||
        style.rotate !== "none"
      )
        return true;
      if (node === hit) break;
    }
    // A slant further up leans the control and what was hit alike.
    for (let node = hit.parentElement; node; node = node.parentElement) {
      const { transform } = getComputedStyle(node);
      if (transform === "none") continue;
      const { b, c } = new DOMMatrixReadOnly(transform);
      if (b || c) return true;
    }
    return false;
  };
  /** Whether a point lies in the corner that a rounded box takes away from what it holds. */
  const outOfRound = (node, x, y) => {
    const style = getComputedStyle(node);
    if (style.overflowX === "visible") return false;
    const box = node.getBoundingClientRect();
    const [left, top] = [
      x - box.left < box.right - x,
      y - box.top < box.bottom - y,
    ];
    const corner =
      style[
        `border${top ? "Top" : "Bottom"}${left ? "Left" : "Right"}Radius`
      ].split(" ");
    const radius = Math.min(
      Number.parseFloat(corner[0]) || 0,
      box.width / 2,
      box.height / 2,
    );
    const across = radius - (left ? x - box.left : box.right - x);
    const down = radius - (top ? y - box.top : box.bottom - y);
    // The curve that cuts is the inner one, inside the line around the box.
    const line = Number.parseFloat(style.borderTopWidth) || 0;
    return (
      across > 0 && down > 0 && Math.hypot(across, down) > radius - line - 1
    );
  };
  // A field cut on the slant or rounded takes the corner of its line away: what lies above shows
  // there and is meant to be pressed. A control that is only covered is still listed among what is
  // at the point.
  const cutAway = (el, x, y) => {
    if (document.elementsFromPoint(x, y).includes(el)) return false;
    for (let node = el.parentElement; node; node = node.parentElement)
      if (
        getComputedStyle(node).clipPath.startsWith("polygon") ||
        outOfRound(node, x, y)
      )
        return true;
    return false;
  };
  /** How far a control falls for each pixel to the right, by the skews of all that it stands in. */
  const lean = (el) => {
    let all = new DOMMatrix();
    for (let node = el; node; node = node.parentElement) {
      const { transform } = getComputedStyle(node);
      if (transform !== "none") all = new DOMMatrix(transform).multiply(all);
    }
    return all.c === 0 && all.a > 0 ? all.b / all.a : 0;
  };
  for (const el of controls) {
    if (el.closest("[inert]") || (front && !front.contains(el))) continue;
    if (
      !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    )
      continue;
    // The label's picture input is hidden on purpose: Scan opens the scanner whose Photo opens it.
    if (
      el.matches('input.sr-only[type="file"][aria-label="Scan label image"]') &&
      [...document.querySelectorAll("a[href], button")].some(
        (way) =>
          way.checkVisibility() &&
          /^Scan\b/.test(
            (way.getAttribute("aria-label") || way.textContent).trim(),
          ),
      )
    )
      continue;
    el.scrollIntoView({
      block: "center",
      inline: "center",
      behavior: "instant",
    });
    const measure = () =>
      [...el.getClientRects()].sort(
        (a, b) => b.width * b.height - a.width * a.height,
      )[0];
    let box = measure();
    // Text kept for screen readers only.
    if (!box || box.width < 3 || box.height < 3) continue;
    const round = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    const r = Math.min(round, box.width / 2, box.height / 2);
    const dx = Math.min(
      Math.max(6, r * 0.3 + 1, box.height * 0.2),
      box.width / 3,
    );
    const dy = Math.min(Math.max(4, r * 0.3 + 1), box.height / 3);
    // Its corners stand where the page's lean puts them, not in the corners of the box round it.
    const k = lean(el);
    const fall = (b) => (Math.abs(k) * b.width < b.height ? Math.abs(k) : 0);
    const upper = (b, x) => fall(b) * (k < 0 ? b.right - x : x - b.left);
    const lower = (b, x) => fall(b) * (k < 0 ? x - b.left : b.right - x);
    const top = (b, x) => [x, b.top + upper(b, x) + dy];
    const bottom = (b, x) => [x, b.bottom - lower(b, x) - dy];
    for (const [at, point] of [
      ["centre", (b) => [b.left + b.width / 2, b.top + b.height / 2]],
      ["top left", (b) => top(b, b.left + dx)],
      ["top right", (b) => top(b, b.right - dx)],
      ["bottom left", (b) => bottom(b, b.left + dx)],
      ["bottom right", (b) => bottom(b, b.right - dx)],
    ]) {
      const outside = ([x, y]) =>
        x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;
      let [x, y] = point(box);
      // Every box around the control is scrolled in turn until the point is in the window.
      for (
        let node = el.parentElement;
        node && outside([x, y]);
        node = node.parentElement
      ) {
        node.scrollBy({
          left: x - innerWidth / 2,
          top: y - innerHeight / 2,
          behavior: "instant",
        });
        box = measure();
        [x, y] = point(box);
      }
      if (outside([x, y])) {
        untested.push(`${name(el)}: ${at}`);
        continue;
      }
      const hit = document.elementFromPoint(x, y);
      const own =
        hit &&
        (el === hit ||
          el.contains(hit) ||
          [...(el.labels ?? [])].some((label) => label.contains(hit)) ||
          // The keypad's keys lie over its field by design: a tap on them types into it.
          (el.matches(".ui-keypad__field") && el.parentElement.contains(hit)));
      if (own) continue;
      // A corner a cut shape leaves out: the ground shows there, or whatever lies beside it, and
      // the control is not under the point at all. One that is only covered still is.
      if (
        at !== "centre" &&
        shaped(el, hit) &&
        (hit?.contains(el) ||
          !document.elementsFromPoint(x, y).some((node) => el.contains(node)))
      )
        continue;
      if (at !== "centre" && cutAway(el, x, y)) continue;
      found.push(`${name(el)}: ${at} is ${name(hit)}`);
      break;
    }
  }
  scrollTo(0, 0);
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 1) found.push(`the page is ${wide}px wider than the window`);
  // From 1100px the main area scrolls, so the document stays as wide as the window whatever it holds.
  for (const main of document.querySelectorAll("main")) {
    const over = main.scrollWidth - main.clientWidth;
    if (!main.checkVisibility() || !main.clientWidth || over <= 1) continue;
    const far = (node) => node.getBoundingClientRect().right;
    // The innermost of those that reach furthest is the one that needs the room.
    const widest = [...main.querySelectorAll("*:not(svg *)")]
      .filter((node) => node.checkVisibility())
      .reduce((a, b) => (far(b) >= far(a) ? b : a));
    found.push(`main is ${over}px wider than itself, by ${name(widest)}`);
  }
  return { found, untested };
}

/** How light a colour is, as the contrast of two is reckoned. */
function light(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The bar's buttons, their colour, and a corner where only what lies behind the bar is painted. */
function barInks() {
  return [
    ...document.querySelectorAll(".shell-header .shell-header__button"),
  ].flatMap((button) => {
    const { left, top, width, height } = button.getBoundingClientRect();
    const seen =
      width > 0 &&
      document
        .elementFromPoint(left + width / 2, top + height / 2)
        ?.closest(".shell-header");
    return seen
      ? {
          name: button.getAttribute("aria-label") || button.textContent.trim(),
          x: Math.max(0, Math.round(left + 4)),
          y: Math.round(top + height - 5),
          color: getComputedStyle(button).color,
        }
      : [];
  });
}

/** What the bar goes by when it picks its ink, for the report of one that cannot be read. */
function barState() {
  const said = (selector) => {
    const el = document.querySelector(selector);
    return `${selector} ${el ? JSON.stringify({ ...el.dataset }) : "none"}`;
  };
  return `the bar stands at ${[".shell-shell", ".shell-header", "main [data-paint]"].map(said).join(", ")}`;
}

/** The bar's buttons whose words are too close to the colour painted behind them. */
async function faint(page) {
  const spots = await page.evaluate(barInks);
  if (!spots.length) return [];
  const { width } = page.viewportSize();
  const { data, info } = await sharp(
    await page.screenshot({ clip: { x: 0, y: 0, width, height: 80 } }),
  )
    .raw()
    .toBuffer({ resolveWithObject: true });
  // A page that changed while its picture was taken says nothing.
  if (JSON.stringify(await page.evaluate(barInks)) !== JSON.stringify(spots))
    return [];
  return spots.flatMap(({ name, x, y, color }) => {
    const at = (y * info.width + x) * info.channels;
    const paint = [...data.subarray(at, at + 3)];
    const ink = color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number);
    const [low, high] = [light(paint), light(ink)].sort((a, b) => a - b);
    const contrast = (high + 0.05) / (low + 0.05);
    return contrast < 4.5
      ? `the bar's "${name}" reads ${contrast.toFixed(1)} to 1, rgb(${ink}) on rgb(${paint})`
      : [];
  });
}

/** Resolves once the page has asked for nothing for a third of a second. */
async function quiet(page, pending) {
  for (let still = 0, spent = 0; still < 300 && spent < 15000; spent += 50) {
    await page.waitForTimeout(50);
    still = pending.size ? 0 : still + 50;
  }
  await page.evaluate(() => document.fonts.ready);
}

/** One app in one state, in one page: the first place is loaded, the rest are moved to inside it. */
async function visit(
  browser,
  engine,
  { places, app, ahead, failed, plan, ice, goals, unteamed },
) {
  const context = await browser.newContext({
    viewport: shots[0],
    reducedMotion: "reduce",
    serviceWorkers: "block",
    timezoneId: "America/Los_Angeles",
  });
  await context.clock.setFixedTime(PINNED_NOW * 1000);
  const page = await context.newPage();
  const pending = new Set();
  page.on("request", (request) => pending.add(request));
  for (const done of ["requestfinished", "requestfailed"])
    page.on(done, (request) => pending.delete(request));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  if (app === "office") await officeReads(page);
  else if (app === "operator") await operatorReads(page);
  else if (app === "grind") await grindReads(page);
  else
    await (app === "rally" ? emptyRally : emptyStride)(page, origin, { ahead });
  // The film desk reads its own games: none, or the one.
  await page.route(`${origin}/api/gameday/hone/video?**`, (route) =>
    route.fulfill({
      json: {
        teamId: new URL(route.request().url()).searchParams.get("team"),
        month: new Date(PINNED_NOW * 1000).toISOString().slice(0, 7),
        enabled: true,
        used: { downloads: 0, downloadMinutes: 0, footageMinutes: 0 },
        livebarn: true,
        upload: true,
        colors: jerseys,
        teams: [],
        games: ahead ? [awayGame] : [],
        jobs: [],
      },
    }),
  );
  // Over the empty team's own answer: a plan and what was shared, or neither.
  if (plan)
    await page.route(
      (url) =>
        url.origin === origin &&
        url.pathname === `/api/${app === "rally" ? "gameday" : "player"}/hone`,
      (route) =>
        route.fulfill({
          json: planRead(
            app === "rally" ? { ...honeRead, viewer } : honeRead,
            plan,
            PINNED_NOW,
          ),
        }),
    );
  // A player with no team has the teams to ask under the heading of Next.
  if (unteamed) {
    const answer = (path, json) =>
      page.route(
        (url) => url.origin === origin && url.pathname === path,
        (route) =>
          route.fulfill({
            json: { csrf: "csrf", guildId: "100000000000000002", ...json },
          }),
      );
    await answer("/api/player", {
      ...homePayload("quiet", PINNED_NOW),
      hero: null,
      stream: [],
      sharpening: [],
      teams: [],
    });
    await answer("/api/player/me", { ...mePayload(), teams: [] });
    await answer("/api/player/join", {
      teams: mePayload().teams.map(({ id, name }) => ({
        id,
        name,
        logo: null,
        canAsk: true,
      })),
      request: null,
    });
  }
  // Rally's All dates reads the team's results from Stride's games, which the empty
  // Rally does not answer. None here: the team has played nothing.
  if (app === "rally")
    await page.route(
      (url) => url.origin === origin && url.pathname === "/api/player/games",
      (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            ...gamesPayload("results", PINNED_NOW, honeRead.team),
            games: [],
          },
        }),
    );
  if (goals)
    await page.route(
      (url) =>
        url.origin === origin &&
        url.pathname === "/api/player/games" &&
        ["goals", "results"].includes(url.searchParams.get("segment")),
      (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            ...(route.request().url().includes("segment=results")
              ? gamesPayload("results", PINNED_NOW, honeRead.team)
              : goalsPayload(goals, PINNED_NOW, {
                  team: honeRead.team,
                  canEdit: app === "rally",
                  season: seasons[0].id,
                  seasons,
                })),
          },
        }),
    );
  await page.route(`${origin}/api/*/hone/privacy**`, (route) =>
    route.fulfill({ json: honePrivacy }),
  );
  if (ice) {
    const { catalog } = iceCatalog();
    const read = `/api/${app === "rally" ? "gameday" : "player"}/hone/ice`;
    await page.route(
      (url) => url.origin === origin && url.pathname === read,
      (route) => route.fulfill({ json: { ...catalog, teamId: honeRead.team } }),
    );
    // The film itself has no picture here: the page shows its place for one.
    await page.route(`${origin}/api/*/hone/replay?**`, (route) =>
      route.fulfill({ contentType: "video/mp4", body: "" }),
    );
    await page.route(`${origin}/api/*/credits?**`, (route) =>
      route.fulfill({
        json: { balance: { available: 84, included: 300, month: "2026-12" } },
      }),
    );
  }
  // Home lists the person's apps, and its profile reads what Stride's does.
  if (app === "home") await mockAccount(page, origin);
  if (app === "home")
    await page.route(`${origin}/api/apps`, (route) =>
      route.fulfill({
        json: {
          apps: [
            {
              id: "player",
              name: "Stride",
              route: "/apps/player",
              embedded: "browser",
              servers: [
                {
                  guildId,
                  name: "Ice Owls",
                  icon: null,
                  context: "",
                  today: false,
                  identity: { name: "Hollander", number: "24" },
                },
              ],
            },
          ],
          dashboard: [],
        },
      }),
    );
  // The empty team answers no block list: without this the page is only its failure.
  if (!failed && ["stride", "rally"].includes(app))
    await page.route(`${origin}/api/people/blocks**`, (route) =>
      route.fulfill({ json: { players: [], blocked: [] } }),
    );
  // Rally's Settings says what the person has chosen.
  if (!failed && app === "rally")
    await page.route(`${origin}/api/player/me**`, (route) =>
      route.fulfill({ json: mePayload() }),
    );
  // A read the server refuses leaves a failure where the page's controls would be.
  const refused = new Set();
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith("/api/") && response.status() >= 400)
      refused.add(`${response.status()} ${pathname}`);
  });
  const failures = [];
  let loaded = false;
  for (const path of places) {
    const from = Date.now();
    const state = failed
      ? "reads refused"
      : plan
        ? `${plan} plan`
        : ice
          ? "open ice"
          : ahead
            ? "one game ahead"
            : "no games";
    const where = `${engine} ${state} ${path}`;
    try {
      await page.setViewportSize(shots[0]);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
      // "!run" is the plan with its session started: a running session has no address.
      const [address, run] = path.split("!");
      if (loaded)
        await page.evaluate((to) => {
          history.pushState(null, "", to);
          dispatchEvent(new PopStateEvent("popstate"));
        }, address);
      else await page.goto(`${origin}${address}`);
      loaded = true;
      await quiet(page, pending);
      if (run) {
        await page
          .getByRole("button", { name: /^(Start session|Run practice)$/ })
          .first()
          .click({ timeout: 10_000 });
        await page
          .getByRole("heading", { level: 1, name: /^Drill 1 of/ })
          .waitFor({ timeout: 10_000 });
        await quiet(page, pending);
      }
      await page.locator("main").first().waitFor({ state: "attached" });
      if (path.includes("side="))
        await page
          .locator('[class*="shell-side--"] .layer-heading h2')
          .first()
          .waitFor({ timeout: 10_000 });
      // The training pages are asked at the narrowest phone too.
      for (const { width, height, text } of plan
        ? [...narrow, ...shots]
        : shots) {
        await page.setViewportSize({ width, height });
        await page.evaluate(async (scale) => {
          document.documentElement.style.fontSize = scale === 1 ? "" : "200%";
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
        }, text);
        let { found: lines, untested } = await page.evaluate(blocked);
        // A poster measures itself again after the window changes, a side turns from a sheet to a
        // pane, and WebKit can say the window's new size before the page scrolls in it: ask until
        // the page rests. What stays covered or never scrolls into view still fails.
        for (
          let asked = 0;
          (lines.length || untested.length) && asked < 15;
          asked++
        ) {
          await page.waitForTimeout(300);
          ({ found: lines, untested } = await page.evaluate(blocked));
        }
        for (const point of untested)
          unseen.add(
            `${where}: ${point} [${width}x${height}${text > 1 ? " doubled text" : ""}]`,
          );
        // Once for the phone's bar and once for the desktop's: the paint is the same at every height.
        if (text === 1 && height === 1000 && [390, 1440].includes(width)) {
          let pale = await faint(page);
          // The bar takes its ink when the shell has heard of the new width: ask until it rests.
          for (let asked = 0; pale.length && asked < 15; asked++) {
            await page.waitForTimeout(300);
            pale = await faint(page);
          }
          if (pale.length) pale.push(await page.evaluate(barState));
          lines = [...lines, ...pale];
        }
        if (lines.length)
          await keepFailure(page, `reach ${where} ${width}x${height} ${text}`);
        for (const line of lines)
          failures.push({
            line: `${where}: ${line}`,
            at: `${width}x${height}${text > 1 ? " doubled text" : ""}`,
          });
      }
    } catch (error) {
      failures.push({
        line: `${where}: ${error.message.split("\n")[0]}`,
        at: "",
      });
    }
    if (!failed)
      for (const read of refused)
        failures.push({ line: `${where}: refused: ${read}`, at: "" });
    refused.clear();
    if (process.env.REACH_VERBOSE)
      console.log(
        `${engine} ${ahead ? "ahead" : "empty"} ${path} ${Date.now() - from} ms, ${failures.length} so far`,
      );
  }
  await context.close();
  return failures;
}

const started = Date.now();
const failures = [];
const unseen = new Set();
// One browser at a time. REACH_ENGINE=webkit or chromium runs only that one.
const engines = Object.entries({ chromium, webkit }).filter(
  ([engine]) =>
    !process.env.REACH_ENGINE || engine === process.env.REACH_ENGINE,
);
if (!engines.length) throw new Error("No engine matched.");
for (const [engine, type] of engines) {
  const browser = await type.launch();
  const jobs = [false, true].flatMap((ahead) =>
    [
      ["stride", stride],
      ["rally", rally],
      ["home", home],
    ].map(([app, list]) => ({
      app,
      ahead,
      places: [...list, ...(ahead ? aheadOnly : [])]
        .filter((place) => place.app === app)
        .map((place) => place.path)
        .filter((path) => !only || path.includes(only)),
    })),
  );
  // The office has a team with games, so it is walked once.
  jobs.push({
    app: "office",
    ahead: false,
    places: office
      .map((place) => place.path)
      .filter((path) => !only || path.includes(only)),
  });
  jobs.push({
    app: "grind",
    ahead: false,
    places: grind.filter((path) => !only || path.includes(only)),
  });
  for (const app of ["stride", "rally"])
    for (const state of ["empty", "full"]) jobs.push(training(app, state));
  jobs.push(sessions("stride"), sessions("rally"));
  jobs.push(
    seasonGoals("stride", "three"),
    seasonGoals("rally", "three"),
    seasonGoals("rally", "none"),
  );
  // The failure a page draws has controls of its own.
  jobs.push({
    app: "operator",
    ahead: false,
    places: operatorPaths
      .map(([, path]) => path)
      .filter((path) => !only || path.includes(only)),
  });
  jobs.push({
    app: "rally",
    ahead: false,
    failed: true,
    places: ["/apps/gameday/team/blocked"].filter(
      (path) => !only || path.includes(only),
    ),
  });
  jobs.push({
    app: "stride",
    ahead: false,
    unteamed: true,
    places: ["/apps/player"].filter((path) => !only || path.includes(only)),
  });
  // A filter that names no page would pass without having tested anything.
  assert.ok(
    jobs.some((job) => job.places.length),
    `REACH_ONLY matches no page: ${only}`,
  );
  const found = await Promise.all(
    jobs
      .filter((job) => job.places.length)
      .map((job) => visit(browser, engine, job)),
  );
  failures.push(...found.flat());
  await browser.close();
}

const grouped = new Map();
for (const { line, at } of failures)
  grouped.set(line, [...(grouped.get(line) ?? []), at]);
for (const [line, at] of [...grouped].sort())
  console.error(`${line} [${at.join(", ")}]`);
// A point nothing can bring into the window is a control nobody can press there.
for (const line of [...unseen].sort()) console.error(`not tested: ${line}`);
console.log(
  `reach check: ${unseen.size} points not tested, ${grouped.size} unreachable, ${Math.round((Date.now() - started) / 1000)} s`,
);
if (grouped.size || unseen.size) process.exitCode = 1;
