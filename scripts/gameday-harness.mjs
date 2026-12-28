import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { Temporal } from "@js-temporal/polyfill";
import { fixtureMedia, seenEditions, serverIcon } from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import { creditFixture } from "./credit-checks.mjs";
import { game, logo, now, people, slots } from "./gameday-fixture.mjs";
import { mockAccount } from "./my-sign-in-check.mjs";
import { gamesPayload, seasons } from "./player-checks/fixture.mjs";
import { goalsPayload, withLoss, writeGoal } from "./season-goals-fixture.mjs";

export { toPlace } from "./account-controls.mjs";
export { game, logo, now, people, slots } from "./gameday-fixture.mjs";

export const origin =
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
export const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-gameday";
await fs.mkdir(output, { recursive: true });

export const guildId = "100000000000000002";

export const sizes = [
  ["phone", 390, 844],
  ["tablet", 820, 1180],
  ["desktop", Number(process.env.SHARPEN_DESKTOP_WIDTH) || 1280, 900],
];
/** Who is in without the goalie, who is the one in the net or Boone. */
const skaterFacts = (item) => {
  const net =
    item.roster?.slots?.find(({ slot }) => slot === "G1")?.personId ??
    item.answers?.find(({ sub }) => sub?.kind === "goalie")?.personId ??
    "p6";
  const came = item.answers?.filter(({ status }) => status === "in") ?? [];
  const silent =
    item.roster?.slots?.some(({ personId }) => personId === net) &&
    !item.answers?.some(({ personId }) => personId === net);
  const skaters = came.filter(({ personId }) => personId !== net).length;
  return {
    skaters,
    skatersOf: Math.max(
      skaters,
      item.people.filter(({ id, suspended }) => id !== net && !suspended)
        .length,
    ),
    goalie:
      came.some(({ personId }) => personId === net) || silent
        ? (item.people.find(({ id }) => id === net)?.name ?? null)
        : null,
    ...(silent ? { goalieSilent: true } : {}),
  };
};
const timeZone = "America/Los_Angeles";
export const clubDate = (seconds) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();

const calledOff = (item) => ["cancelled", "postponed"].includes(item.status);
const engine = process.env.SHARPEN_BROWSER === "webkit" ? webkit : chromium;
export const browser = await engine.launch({ headless: true });

export async function open(
  size,
  setup,
  { hasTouch = false, userAgent, timezoneId, engine = browser } = {},
) {
  const [, width, height] = size;
  const context = await engine.newContext({
    viewport: { width, height },
    hasTouch,
    userAgent,
    timezoneId,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  // A style that a lost signal cuts off on its way is reported by React as an error without words.
  let lost = false;
  const setOffline = context.setOffline.bind(context);
  context.setOffline = (offline) => {
    lost ||= offline;
    return setOffline(offline);
  };
  page.on("pageerror", ({ message }) => {
    if (!lost || message !== "Event") errors.push(message);
  });
  await fixtureMedia(page);
  await seenEditions(page);
  const writes = [];
  const benchWrites = [];
  const written = async (trigger, match = () => true) => {
    const landed = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === "/api/gameday/action" &&
        match(request.postDataJSON()),
      { timeout: 10_000 },
    );
    // A press that fails says why, rather than the request it never sent.
    landed.catch(() => {});
    await trigger();
    return (await landed).postDataJSON();
  };
  /** The answer to the next matching write, once the page has it. */
  const answered = (match) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/gameday/action" &&
        match(response.request().postDataJSON()),
      { timeout: 10_000 },
    );
  const server = {
    now,
    // The waitlist of the game: see `benchSeed`; null is nobody waiting.
    bench: null,
    games: [game("g1")],
    today: null,
    // The teams the server lists; one means no team switch.
    teams: [{ id: "t1", name: "Ice Owls", logo: logo("#2f6fed") }],
    canPlanTrips: true,
    rules: true,
    action: null,
    attendance: new Map(),
    revision: 1,
    rollCall: null,
    csrf: "csrf",
    viewer: { discordId: "200000000000000001", personId: null },
    unseen: new Set(),
    refused: 0,
    // What this page last saw of a game, when someone else changed it since.
    shown: new Map(),
  };
  setup?.(server);
  // The Game Day page is a framed request, which the server serves without a session; a
  // scenario sets `unframed` to load it the way a browser tab would.
  await page.route(`${origin}/apps/gameday**`, (route) =>
    route.request().resourceType() === "document" && !server.unframed
      ? route.continue({
          headers: {
            ...route.request().headers(),
            "sec-fetch-dest": "iframe",
          },
        })
      : route.fallback(),
  );
  // Home and the focused game reflect the same captain's marks and revision.
  const gameSnapshot = (found) => {
    const rows = [...server.attendance.values()].filter(
      (row) => !server.unseen.has(row.personId),
    );
    return {
      ...found,
      now: server.now,
      rollCall: server.rollCall ?? found.rollCall,
      attendance: [...found.attendance, ...rows],
      revision: server.revision,
    };
  };
  await page.route(`${origin}/api/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/apps")
      return route.fulfill({
        json: {
          apps: (server.apps ?? ["gameday", "player"]).map((id) => ({
            id,
            servers: [
              { guildId, name: "Owls Hockey", icon: serverIcon, context: "" },
            ],
          })),
        },
      });
    if (path === "/api/servers" || path === "/api/profile-servers")
      return route.fulfill({
        json: {
          servers:
            path === "/api/servers"
              ? []
              : [{ id: guildId, name: "Owls Hockey", icon: serverIcon }],
        },
      });
    if (path === "/api/profile")
      return route.fulfill({
        json: {
          csrf: "csrf",
          guildId,
          operator: false,
          settings: false,
          enabledModules: ["team", "sharpening"],
          server: { id: guildId, name: "Owls Hockey", icon: serverIcon },
          profile: {
            discord_id: "200000000000000001",
            name: "Bombay",
            display_name: "Bombay",
          },
          equipment: { epoch: 0, cyclesPerBlade: 6 },
          events: [],
          teams: [],
          hollows: [],
        },
      });
    if (path === "/api/gameday/credits")
      return route.fulfill({ json: creditFixture(url, false) });
    if (path === "/api/gameday/today") {
      if (server.today) return server.today(route);
      return route.fulfill({
        json: {
          date: clubDate(server.now),
          now: server.now,
          games: server.games.filter((item) => !calledOff(item)),
          calledOff: server.games.filter(calledOff),
          canPlanTrips: server.canPlanTrips,
          rules: server.rules,
          teams: server.teams,
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    }
    if (path === "/api/player/ice")
      return route.fulfill({
        json: {
          status: "off",
          now: server.now,
          sessions: [],
          timeZone,
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    if (path === "/api/gameday/home" || path === "/api/gameday/calendar") {
      if (server.today) return server.today(route);
      const team = server.teams.find(
        (item) => item.id === url.searchParams.get("team"),
      );
      if (!team)
        return route.fulfill({
          status: 403,
          json: { error: "Captains and Alternates only", code: "not-captain" },
        });
      const mine = server.games
        .filter((item) => (item.teamId ?? server.teams[0].id) === team.id)
        .sort((a, b) => a.startsAt - b.startsAt);
      const live = mine.filter((item) => !calledOff(item));
      // Today is the first game when it starts within the day; the rest are upcoming.
      const isToday = live[0] && live[0].startsAt < server.now + 20 * 3600;
      const standing = (item) => ({
        in: item.answers?.filter((a) => a.status === "in").length ?? 0,
        ...skaterFacts(item),
        noReply: item.nudgeable?.length ?? 2,
        lineup: item.roster?.state ?? null,
        lineupEnabled: item.lineupEnabled,
        duties: item.duties ?? 4,
        hasGoalie: item.hasGoalie ?? true,
        ...(item.hasGoalie === false && { goalie: null }),
        nudge: {
          count: item.nudgeable?.length ?? 2,
          people: (item.nudgeable ?? ["p1", "p2"]).slice(0, 4).map((id) => {
            const who = item.people.find((p) => p.id === id);
            return { id, name: who?.name ?? id, number: who?.number ?? null };
          }),
        },
      });
      if (path === "/api/gameday/calendar") {
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const fixtures = new Map(mine.map((g) => [g.id, g]));
        for (const g of server.played ?? [])
          if (g.teamId === team.id) fixtures.set(g.id, g);
        const games = [];
        for (const g of fixtures.values()) {
          const endsAt = g.endsAt ?? g.startsAt + g.minutes * 60;
          const date = clubDate(g.startsAt);
          if (date > to || (date < from && clubDate(endsAt - 1) < from))
            continue;
          const current = g.status === "scheduled" && endsAt > server.now;
          games.push({
            ...g,
            date,
            endsAt,
            timeZone,
            standing: current
              ? {
                  ...standing(g),
                  nudgeCount:
                    g.nudgeable?.filter((id) => id !== server.viewer.personId)
                      .length ?? 0,
                }
              : null,
          });
        }
        return route.fulfill({
          json: {
            team,
            games,
            from,
            to,
            now: server.now,
            leagueLinked: server.leagueLinked ?? false,
            timeZone,
            csrf: server.csrf,
            viewer: server.viewer,
            guildId,
          },
        });
      }
      const upcoming = live.slice(isToday ? 1 : 0);
      return route.fulfill({
        json: {
          date: "2026-12-09",
          now: server.now,
          team: { ...team, minDressed: 6 },
          teams: server.teams,
          today: isToday
            ? {
                ...gameSnapshot(live[0]),
                standing: standing(live[0]),
                wrapUp: live[0].wrapUp ?? true,
              }
            : null,
          upcoming: upcoming.map((item) => ({
            ...item,
            standing: standing(item),
          })),
          calledOff: mine.filter(calledOff).map((item) => ({
            ...item,
            restorable: item.restorable ?? true,
          })),
          played: server.played ?? [],
          players: 12,
          leagueLinked: server.leagueLinked ?? false,
          subs: 7,
          attention: [],
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    }
    if (path === "/api/gameday/game") {
      const found =
        server.shown.get(url.searchParams.get("id")) ??
        server.games.find((g) => g.id === url.searchParams.get("id"));
      if (!found)
        return route.fulfill({
          status: 404,
          json: { error: "Game not found.", code: "unknown-game" },
        });
      const snapshot = gameSnapshot(found);
      if (url.searchParams.get("since") === String(server.revision)) {
        const dismissedAnnouncements = snapshot.announcements
          ?.filter((note) => note.dismissed)
          .map(({ id, version }) => ({ id, version }));
        return route.fulfill({
          json: {
            unchanged: true,
            ...(dismissedAnnouncements?.length && { dismissedAnnouncements }),
            now: server.now,
            revision: server.revision,
            csrf: server.csrf,
            viewer: server.viewer,
          },
        });
      }
      return route.fulfill({
        json: {
          ...snapshot,
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    }
    if (path === "/api/gameday/action") {
      const payload = route.request().postDataJSON();
      writes.push(payload);
      if (process.env.SHARPEN_DEBUG)
        console.log("write", JSON.stringify(payload));
      if (route.request().headers()["x-csrf-token"] !== server.csrf) {
        server.refused += 1;
        return route.fulfill({
          status: 403,
          json: { error: "This page is out of date.", code: "stale-page" },
        });
      }
      if (server.action) {
        let handled = false;
        const answered = {
          fulfill: (answer) => {
            handled = true;
            return route.fulfill(answer);
          },
        };
        await server.action(answered, payload);
        if (handled) return;
      }
      const g = server.games.find((item) => item.id === payload.gameId);
      const lineupConflict = (expected) => {
        if (!g?.roster || expected === g.roster.revision) return null;
        server.shown.delete(g.id);
        return route.fulfill({
          json: {
            conflict: {
              current: { ...g.roster },
              by: "Dolo",
              at: now,
            },
            revision: server.revision,
          },
        });
      };
      const lineupSaved = () => {
        g.roster = { ...g.roster, revision: g.roster.revision + 1 };
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              state: g.roster.state,
              revision: g.roster.revision,
              staged: g.roster.staged ?? 0,
            },
            revision: server.revision,
          },
        });
      };
      if (g && payload.action === "availability-for") {
        // The server's rule: no row inserts, the stored value again is a no-op,
        // and a changed answer moves the lineup's revision.
        const row = g.answers.find((a) => a.personId === payload.personId);
        const rosterFrom = g.roster?.revision ?? null;
        if (row && row.status === payload.status)
          return route.fulfill({
            json: {
              saved: true,
              changed: false,
              current: { ...row, rosterFrom, rosterRevision: rosterFrom },
              revision: server.revision,
            },
          });
        if (row && row.version !== payload.expectedVersion) {
          server.shown.delete(g.id);
          return route.fulfill({
            json: {
              conflict: {
                current: row ?? null,
                by: row?.by ?? "Dolo",
                at: now,
              },
              revision: server.revision,
            },
          });
        }
        const next = {
          timing: "",
          note: "",
          runningLateAt: null,
          ...row,
          personId: payload.personId,
          status: payload.status,
          by: "Bombay",
          at: now,
          version: row ? row.version + 1 : 0,
        };
        g.answers = [
          ...g.answers.filter((a) => a.personId !== payload.personId),
          next,
        ];
        if (g.roster) g.roster.revision += 1;
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              ...next,
              rosterFrom,
              rosterRevision: g.roster?.revision ?? null,
            },
            revision: server.revision,
          },
        });
      }
      if (g?.nightGoals && payload.action === "goals-set") {
        const night = g.nightGoals;
        if (night.version !== payload.version)
          return route.fulfill({
            json: {
              conflict: { current: night, by: "Dolo", at: now },
              revision: server.revision,
            },
          });
        g.nightGoals = nameGoals(g, payload.goals);
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: g.nightGoals,
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "mvp-set") {
        if ((g.mvp?.version ?? null) !== payload.expectedVersion) {
          server.shown.delete(g.id);
          return route.fulfill({
            json: {
              conflict: { current: g.mvp, by: g.mvp?.by ?? "Dolo", at: now },
              revision: server.revision,
            },
          });
        }
        g.mvp = payload.personId
          ? {
              personId: payload.personId,
              by: "Bombay",
              byId: server.viewer.discordId,
              at: now,
              version: g.mvp ? g.mvp.version + 1 : 0,
            }
          : null;
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: g.mvp,
            revision: server.revision,
          },
        });
      }
      if (
        g &&
        [
          "roster-move",
          "roster-publish",
          "roster-update",
          "roster-rebuild",
        ].includes(payload.action)
      ) {
        const refused = lineupConflict(payload.expectedRevision);
        if (refused) return refused;
        // A publish over hard issues is asked first, with the hash of the issues shown; a changed hash asks again.
        const gate = server.gate;
        if (
          gate &&
          payload.action === "roster-publish" &&
          (!payload.anyway || payload.hash !== gate.hash)
        ) {
          server.gateAsks = (server.gateAsks ?? 0) + 1;
          return route.fulfill({
            status: 409,
            json: {
              error: payload.anyway ? "Issues changed" : "Publish anyway?",
              code: "issues",
              hash: gate.hash,
              lines: gate.lines,
              ineligible: gate.ineligible !== false,
            },
          });
        }
        if (payload.put)
          g.roster.slots = g.roster.slots.flatMap((x) =>
            x.slot === payload.put.to
              ? { ...x, personId: payload.put.personId }
              : x.personId === payload.put.personId
                ? []
                : x,
          );
        if (payload.action === "roster-move") {
          const from = g.roster.slots.find((x) => x.slot === payload.from);
          const to = g.roster.slots.find((x) => x.slot === payload.to);
          g.roster.slots = g.roster.slots.map((x) =>
            x === from
              ? { ...x, personId: to.personId }
              : x === to
                ? { ...x, personId: from.personId }
                : x,
          );
        }
        return lineupSaved();
      }
      if (g && payload.action === "lineup-method") {
        server.methodWrites = (server.methodWrites ?? 0) + 1;
        if (server.methodDelay) await server.methodDelay();
        if (server.methodRefused)
          return route.fulfill({
            status: 400,
            json: {
              error: "Pick Hone or Traditional.",
              code: "bad-input",
            },
          });
        const changed = ["lineupEnabled", "matchPositions", "method"].some(
          (key) => key in payload && g[key] !== payload[key],
        );
        if (changed && !payload.method) {
          if ("lineupEnabled" in payload) {
            g.lineupEnabled = payload.lineupEnabled;
            g.fallbackLineup = g.lineupEnabled
              ? null
              : g.answers
                  .filter(
                    (a) =>
                      a.status === "in" &&
                      !a.waiting &&
                      !g.people.find((person) => person.id === a.personId)
                        ?.suspended,
                  )
                  .map((a) => a.personId);
            g.fallbackGoalies = g.fallbackLineup?.filter((id) => id === "p6");
          }
          if ("matchPositions" in payload)
            g.matchPositions = payload.matchPositions;
          const revision = (g.roster?.revision ?? server.revision) + 1;
          const updated =
            g.matchPositions !== false
              ? slots
              : slots.map((s, i) =>
                  i === 0
                    ? s
                    : { ...s, slot: `L1S${i}`, position: "X", rankUsed: null },
                );
          g.roster =
            g.lineupEnabled === false
              ? null
              : {
                  state: "draft",
                  ...g.roster,
                  revision,
                  slots: updated,
                  staged: g.roster?.published ? 5 : 0,
                };
          server.revision += 1;
        } else if (changed) {
          g.method = payload.method;
          // The draft is rebuilt: the people who are not locked take the other order, locked ones stay.
          if (g.roster) {
            const free = g.roster.slots.filter((x) => x.personId && !x.locked);
            const order = free.map((x) => x.personId).reverse();
            g.roster.slots = g.roster.slots.map((x) =>
              free.includes(x) ? { ...x, personId: order[free.indexOf(x)] } : x,
            );
            // A published lineup stays as it was: the rebuilt seats wait as staged changes under Update lineup.
            if (g.roster.state === "published")
              g.roster.staged =
                (g.roster.staged ?? 0) +
                free.filter((x, i) => x.personId !== order[i]).length;
            g.roster.revision += 1;
          }
          server.revision += 1;
        }
        return route.fulfill({
          json: {
            saved: true,
            changed,
            current: {
              method: g.method,
              lineupEnabled: g.lineupEnabled,
              matchPositions: g.matchPositions,
              teamId: g.teamId,
              gameId: g.id,
            },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "alert-apply") {
        const refused = lineupConflict(payload.revision);
        if (refused) return refused;
        g.alerts = g.alerts.filter((a) => a.id !== payload.alertId);
        return lineupSaved();
      }
      if (payload.action === "game-add") {
        const added = game("g9", {
          opponent: payload.opponent ?? "Wolves",
          date: payload.date,
          time: payload.time,
          startsAt: now + 7 * 86_400,
          rink: payload.rink || null,
        });
        server.games.push(added);
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: added.id, status: "scheduled" },
            revision: server.revision,
          },
        });
      }
      if (
        g &&
        ["game-cancel", "game-restore", "game-edit"].includes(payload.action)
      ) {
        if (payload.action === "game-cancel") g.status = "cancelled";
        if (payload.action === "game-restore") g.status = "scheduled";
        if (payload.action === "game-edit")
          Object.assign(g, {
            ...(payload.time ? { time: payload.time } : {}),
            ...(payload.rink !== undefined ? { rink: payload.rink } : {}),
          });
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: g.id, status: g.status },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "game-nudge")
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: server.quiet
              ? { queued: 0, at: now, quiet: true }
              : { queued: g.nudgeable.length, at: now, quiet: false },
            revision: server.revision,
          },
        });
      if (g && payload.action === "post-retry") {
        g.post = { failed: false, reason: null, retryable: false };
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: g.id, key: "card" },
            revision: server.revision,
          },
        });
      }
      if (
        g &&
        (payload.action === "approval-set" ||
          payload.action === "approval-clear")
      ) {
        const set = payload.action === "approval-set";
        g.approvals = (g.approvals ?? []).filter(
          (item) => item.personId !== payload.personId,
        );
        if (set)
          g.approvals.push({
            personId: payload.personId,
            scope: payload.scope,
            note: payload.note,
            by: "Hollander",
            at: now,
          });
        g.people = g.people.map((person) =>
          person.id === payload.personId
            ? {
                ...person,
                issues: [
                  set
                    ? { kind: "approved", hard: false, personId: person.id }
                    : {
                        kind: "not-on-roster",
                        hard: false,
                        personId: person.id,
                      },
                ],
              }
            : person,
        );
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: g.id, personId: payload.personId },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "susp-review") {
        if (!(g.reviews ?? []).some((item) => item.id === payload.reviewId))
          return route.fulfill({
            status: 400,
            json: { error: "Already decided", code: "bad-input" },
          });
        g.reviews = g.reviews.filter((item) => item.id !== payload.reviewId);
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { reviewId: payload.reviewId, decision: payload.decision },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "league-decide") {
        // The race loser: the change is gone already.
        if (!g.leagueChanges.some((item) => item.id === payload.id))
          return route.fulfill({
            status: 400,
            json: { error: "Already decided.", code: "bad-input" },
          });
        g.leagueChanges = g.leagueChanges.filter(
          (item) => item.id !== payload.id,
        );
        server.revision += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              reviewId: payload.id,
              decision: payload.decision,
              gameId: g.id,
            },
            revision: server.revision,
          },
        });
      }
      if (g && payload.action === "alert-claim")
        g.alerts = g.alerts.map((a) =>
          a.id === payload.alertId ? { ...a, claimedBy: "Bombay" } : a,
        );
      if (payload.action === "attendance-mark") {
        // The server's version rule: a conflict only when the row exists, its
        // status differs and the expected version is not the stored one.
        const before = server.attendance.get(payload.personId);
        if (
          before &&
          before.status !== payload.status &&
          before.version !== payload.expectedVersion
        ) {
          server.unseen.delete(payload.personId);
          return route.fulfill({
            json: {
              conflict: { current: before, by: before.by, at: before.at },
              revision: server.revision,
            },
          });
        }
        if (before && before.status === payload.status)
          return route.fulfill({
            json: {
              saved: true,
              changed: false,
              current: before,
              revision: server.revision,
            },
          });
      }
      server.revision += 1;
      if (payload.action === "attendance-confirm")
        server.rollCall = { by: "Bombay", at: now };
      if (payload.action === "attendance-all-showed")
        server.rollCall = { by: "Bombay", at: now };
      if (payload.action === "attendance-mark") {
        const before = server.attendance.get(payload.personId);
        const row = {
          personId: payload.personId,
          status: payload.status,
          source: "app",
          by: "Bombay",
          byId: server.viewer.discordId,
          at: now,
          deviceAt: payload.deviceAt,
          sheetPlayed: null,
          disagreement: null,
          version: before ? before.version + 1 : 0,
        };
        server.attendance.set(payload.personId, row);
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: row,
            revision: server.revision,
          },
        });
      }
      if (payload.action === "attendance-all-showed") {
        const rows = [];
        for (const p of people.slice(0, 6))
          if (!server.attendance.get(p.id)?.status) {
            const row = {
              personId: p.id,
              status: payload.noShow?.includes(p.id) ? "no_show" : "here",
              source: "app",
              by: "Bombay",
              byId: server.viewer.discordId,
              at: now,
              deviceAt: null,
              sheetPlayed: null,
              disagreement: null,
              version: 0,
            };
            server.attendance.set(p.id, row);
          }
        for (const row of server.attendance.values())
          rows.push({
            personId: row.personId,
            status: row.status,
            version: row.version,
          });
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              marked: rows.length,
              skipped: [],
              rows,
              confirmed: { by: "Bombay", at: now },
            },
            revision: server.revision,
          },
        });
      }
      return route.fulfill({
        json: {
          saved: true,
          changed: true,
          current: null,
          revision: server.revision,
        },
      });
    }
    if (
      (path === "/api/gameday/bench/events" ||
        path === "/api/gameday/bench/duties") &&
      route.request().method() === "GET"
    )
      return route.fulfill({
        json: {
          ...(path.endsWith("/duties")
            ? { game: url.searchParams.get("game"), duties: [], eligible: [] }
            : { events: [], mayManage: true }),
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    if (
      path === "/api/player/games" &&
      ["goals", "results"].includes(url.searchParams.get("segment"))
    ) {
      const team = url.searchParams.get("team");
      if (url.searchParams.get("segment") === "results")
        return route.fulfill({
          json: {
            csrf: server.csrf,
            ...withLoss(gamesPayload("results", server.now, team), server.now),
          },
        });
      // `goals` names the set the team starts with.
      server.goalsHeld ??= goalsPayload(server.goals ?? "none", server.now, {
        team,
        canEdit: server.goalsEdit ?? true,
        season: seasons[0].id,
        seasons,
      });
      return route.fulfill({
        json: { csrf: server.csrf, ...server.goalsHeld },
      });
    }
    if (path === "/api/gameday/bench/joins")
      return route.fulfill({ json: { requests: [], csrf: "csrf" } });
    if (path === "/api/gameday/bench/goals") {
      const payload = route.request().postDataJSON();
      benchWrites.push(payload);
      return route.fulfill({ json: writeGoal(server.goalsHeld, payload) });
    }
    if (path === "/api/gameday/bench/waitlist") {
      return route.fulfill({
        json: {
          ...benchRead(server.bench),
          timeZone: "America/Los_Angeles",
          csrf: server.csrf,
          viewer: server.viewer,
          guildId,
        },
      });
    }
    if (path === "/api/gameday/bench/action") {
      const payload = route.request().postDataJSON();
      benchWrites.push(payload);
      if (route.request().headers()["x-csrf-token"] !== server.csrf)
        return route.fulfill({
          status: 403,
          json: { error: "This page is out of date.", code: "stale-page" },
        });
      return route.fulfill({
        json: benchAction(server.bench, payload, server),
      });
    }
    // A scenario sets `server.tours` to take the tour: what the server offers and what it kept.
    if (path === "/api/tours" && server.tours) {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            progress: server.tours.progress,
            available: server.tours.available,
            csrf: server.csrf,
          },
        });
      const payload = route.request().postDataJSON();
      server.tours.saved.push(payload);
      server.tours.progress[payload.tour] = {
        status: payload.status,
        step: payload.step,
        version: payload.version,
        updatedAt: 1,
      };
      return route.fulfill({
        json: { tour: payload.tour, progress: { ...payload, updatedAt: 1 } },
      });
    }
    if (process.env.SHARPEN_DEBUG) console.log("unmocked", path);
    return route.fulfill({ status: 503, json: { error: "Unavailable." } });
  });
  await mockAccount(page, origin);
  if (process.env.SHARPEN_DEBUG)
    page.on("console", (m) => console.log("console", m.text()));
  // Every flow ends with no uncaught page error.
  const close = context.close.bind(context);
  context.close = async () => {
    await close();
    assert.deepEqual(errors, [], `page errors at ${width}px`);
  };
  /** The next matching write to the waitlist route, and what it carried. */
  const benched = async (trigger, match = () => true) => {
    const landed = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === "/api/gameday/bench/action" &&
        match(request.postDataJSON()),
      { timeout: 10_000 },
    );
    // A press that fails says why, rather than the request it never sent.
    landed.catch(() => {});
    await trigger();
    return (await landed).postDataJSON();
  };
  return {
    page,
    context,
    server,
    // A time jump advances the Worker and browser together, preserving any phone skew.
    advance(ms) {
      server.now += ms / 1000;
      return page.clock.fastForward(ms);
    },
    writes,
    benchWrites,
    written,
    benched,
    answered,
    errors,
    size,
  };
}

/**
 * One game's waitlist: who holds a seat and who waits, each with the version of their answer.
 * `seated` and `waiting` list people by harness id; `max` is the skaters' seat count.
 */
/** Our goals as the server keeps them: the list, and the same goals for the recap. */
export const nameGoals = (g, goals, over = {}) => {
  const person = (id) => g.people.find((one) => one.id === id);
  g.goalRows = goals.map(({ scorerId, assistIds }) => ({
    period: null,
    time: null,
    scorer: scorerId ? person(scorerId).name : "Nobody named",
    ...(person(scorerId)?.number && { numeral: person(scorerId).number }),
    assists: assistIds.map((id) => person(id).name),
  }));
  return {
    from: "night",
    open: true,
    may: g.people.map(({ id }) => id),
    ...g.nightGoals,
    goals,
    version: `v${Number(g.nightGoals?.version.slice(1) ?? 0) + 1}`,
    ...over,
  };
};

export const benchSeed = (overrides = {}) => ({
  max: 1,
  seated: ["p1"],
  waiting: ["p2", "p3"],
  versions: { p1: 1, p2: 1, p3: 1 },
  results: new Map(),
  ...overrides,
});

const benchRow = (id, place) => {
  const person = people.find((item) => item.id === id);
  return {
    personId: id,
    numeral: person.number,
    name: person.name,
    position: "D",
    sub: false,
    late: false,
    leavesEarly: false,
    ...(place ? { place } : {}),
  };
};

/** The waitlist read the server gives (WaitlistRead in src/team/gameday-bench.ts), from the mock's state. */
export function benchRead(state) {
  const bench = state ?? benchSeed({ seated: [], waiting: [] });
  const over = bench.seated.length > bench.max;
  /** @type {import("../src/team/gameday-bench").WaitlistRead} */
  const read = {
    game: "g1",
    whoIsIn: {
      header: {
        skaters: { in: bench.seated.length, max: bench.max },
        goalies: 0,
      },
      groups: [
        ...(bench.seated.length
          ? [{ key: "any", rows: bench.seated.map((id) => benchRow(id)) }]
          : []),
        ...(bench.waiting.length
          ? [
              {
                key: "waitlist",
                rows: bench.waiting.map((id, i) => benchRow(id, i + 1)),
              },
            ]
          : []),
      ],
      gap: null,
      duties: [],
      viewerIsSub: false,
    },
    bench: {
      skaters: { in: bench.seated.length, max: bench.max },
      goalies: { in: 0, max: null },
    },
    may: {
      ...Object.fromEntries(
        bench.seated.map((id) => [
          id,
          { moveIn: false, toWaitlist: over, moveUp: false, moveDown: false },
        ]),
      ),
      ...Object.fromEntries(
        bench.waiting.map((id, i) => [
          id,
          {
            moveIn: true,
            toWaitlist: false,
            moveUp: i > 0,
            moveDown: i < bench.waiting.length - 1,
          },
        ]),
      ),
    },
    answered: Object.fromEntries(
      [...bench.seated, ...bench.waiting].map((id, i) => [
        id,
        { version: bench.versions[id], at: now - (i + 1) * 3600 },
      ]),
    ),
  };
  return read;
}

/**
 * A waitlist move as the server answers it (BenchResult in src/team/gameday-bench.ts): saved, the current state of a
 * stale version, or `confirm` for a move in at a full seat without `anyway`. A replay of a request id gets the stored
 * answer back. Moving up or down raises the version of both rows that swapped.
 */
export function benchAction(state, payload, server) {
  const bench = state ?? benchSeed({ seated: [], waiting: [] });
  const { requestId, action, personId, expectedVersion, anyway } = payload;
  const stored = bench.results.get(requestId);
  if (stored) return stored;
  const place = (id) => bench.waiting.indexOf(id) + 1;
  const view = (id) => ({
    personId: id,
    place: place(id) || null,
    version: bench.versions[id] ?? null,
  });
  server.revision += 1;
  const answer = (result) => {
    bench.results.set(requestId, result);
    return result;
  };
  if (
    expectedVersion !== undefined &&
    expectedVersion !== null &&
    expectedVersion !== bench.versions[personId]
  )
    return answer({
      conflict: { current: view(personId), by: "Dolo", at: now },
      revision: server.revision,
    });
  if (
    action === "move-in" &&
    anyway !== true &&
    bench.seated.length >= bench.max
  )
    return answer({
      confirm: { seat: "skaters", in: bench.seated.length, max: bench.max },
      revision: server.revision,
    });
  const at = bench.waiting.indexOf(personId);
  let other = null;
  if (action === "move-in" && at >= 0) {
    bench.waiting.splice(at, 1);
    bench.seated.push(personId);
  } else if (action === "to-waitlist" && bench.seated.includes(personId)) {
    bench.seated.splice(bench.seated.indexOf(personId), 1);
    bench.waiting.unshift(personId);
  } else if (action === "move-up" && at > 0) {
    other = bench.waiting[at - 1];
    [bench.waiting[at - 1], bench.waiting[at]] = [
      bench.waiting[at],
      bench.waiting[at - 1],
    ];
  } else if (
    action === "move-down" &&
    at >= 0 &&
    at < bench.waiting.length - 1
  ) {
    other = bench.waiting[at + 1];
    [bench.waiting[at + 1], bench.waiting[at]] = [
      bench.waiting[at],
      bench.waiting[at + 1],
    ];
  } else
    return answer({
      saved: true,
      changed: false,
      current: view(personId),
      revision: server.revision,
    });
  bench.versions[personId] += 1;
  if (other) bench.versions[other] += 1;
  return answer({
    saved: true,
    changed: true,
    current: view(personId),
    revision: server.revision,
  });
}

/** Words that describe the system, or that the guide renamed, never show. */
const FORBIDDEN = [
  /Not applied/,
  /Saves when online/,
  /\bMissing\b/,
  /\bTBD\b/,
  /Mark Here/,
  /answered (In|Out|Maybe)\b/,
  /Here \d+ of \d+/,
  /\b1 no-shows\b/,
];
/** The UI rules that can be read off the page; every screenshot is taken under them. */
export const guide = async (t, name) => {
  const found = await t.page.evaluate(async () => {
    // What slides in stands past the edge until it has arrived. An endless motion never does.
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (motion) =>
            motion.timeline === document.timeline &&
            motion.playState === "running" &&
            motion.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((motion) => motion.finished),
    );
    const width = document.documentElement.clientWidth;
    const overlay =
      ".modal, .sheet, dialog.choice-dialog:modal, .select-popup, .popup-positioner .popover, .row-menu-popup, [data-base-ui-toast], .toast, .me-toast, .tour-spot, .coach";
    const wide = [];
    const shadows = [];
    for (const node of document.querySelectorAll("body *")) {
      // Auth keeps the native picker mounted. A closed dialog has no painted box.
      if (
        node.matches("dialog.choice-dialog:not([open])") &&
        !node.getClientRects().length
      )
        continue;
      const box = node.getBoundingClientRect();
      if (
        box.width &&
        box.right > width + 1 &&
        // A drawing cuts off its own shapes. The drawing itself is measured.
        !(
          node.ownerSVGElement &&
          getComputedStyle(node.ownerSVGElement).overflow !== "visible"
        ) &&
        // So does the field of an error page, whose stage is larger than it.
        !(
          node.closest(".er__stage") &&
          document.documentElement.scrollWidth <= width
        ) &&
        !node.closest(".sr-only, [hidden], .sheet-viewport, .modal-viewport") &&
        // The ice line under an empty page's drawing runs on, and its field cuts it off.
        !(
          node.matches('.rally-team-field__art > [data-part="floor"]') &&
          document.documentElement.scrollWidth <= width
        ) &&
        // A slab's thumb cuts off its fill, which runs past it on purpose. The thumb itself is measured.
        !(
          node.matches(".ui-slab__thumb > i") &&
          getComputedStyle(node.parentElement).clipPath !== "none"
        ) &&
        // Open ice draws its empty sheet larger than the picture, which crops it.
        !(
          node.closest(".hone-ice__film") &&
          document.documentElement.scrollWidth <= width
        ) &&
        // A result's halves stand aside for the winner; their board clips them.
        !node.closest(".ui-score-entry__board") &&
        // A slab's fill leans past its end and the slab clips it. The slab itself is measured.
        !node.closest(".ui-slab__thumb") &&
        // The sign-in cloth bleeds off both sides, and the page does not scroll.
        !(
          node.closest(".auth-cloth") &&
          document.documentElement.scrollWidth <= width
        ) &&
        // The jersey of a player card hangs off its side by design, and the page does not scroll.
        !(
          node.closest(".stride-season__card-sweater") &&
          document.documentElement.scrollWidth <= width
        ) &&
        getComputedStyle(node).position !== "fixed"
      )
        // Which one of many: its parent and how far it reaches.
        wide.push(
          `${node.tagName}.${node.className} in ${node.parentElement?.className} to ${Math.round(box.right)}`,
        );
      if (
        getComputedStyle(node).boxShadow !== "none" &&
        // An inset ring draws a border, as the kit's jersey disc does: only a cast shadow counts.
        !/\binset\b/.test(getComputedStyle(node).boxShadow) &&
        !node.closest(overlay) &&
        !node.matches(".scrim, .layer, [class*=viewport]")
      )
        shadows.push(`${node.tagName}.${node.className}`);
    }
    // A row shows an icon only for a state it has: never an empty ring or an action icon on every row.
    const icons = [];
    for (const row of document.querySelectorAll(".player-row")) {
      // A number plate is a drawing. Only the sign at its corner is an icon.
      const drawn = [...row.querySelectorAll("svg, .ui-plate__mark")].filter(
        (icon) => !icon.matches(".ui-plate > svg"),
      );
      const stray = drawn.filter((icon) => !icon.closest(".roll-disc"));
      if (
        stray.length ||
        (row.matches(".player-row--none, .player-row--running") && drawn.length)
      )
        icons.push(row.textContent?.slice(0, 20));
    }
    return { wide, shadows, icons, text: document.body.textContent };
  });
  const where = `${name} ${t.size[0]}`;
  assert.deepEqual(found.wide, [], `${where}: wider than the viewport`);
  assert.deepEqual(found.shadows, [], `${where}: a shadow outside an overlay`);
  assert.deepEqual(found.icons, [], `${where}: an icon on every row`);
  for (const word of FORBIDDEN)
    assert.ok(!word.test(found.text), `${where}: shows ${word}`);
};

/** The plan of the open rink guide: a sheet in the address stands lit, a
 * game's own sheet is marked as ours, and a chosen place is pressed. */
export const planMark = (page, id) =>
  page
    .getByRole("region", { name: "Plan" })
    .locator(
      `.rinks-plan__view:not([data-old]) [data-pin="${id}"]:is([data-lit], [data-ours], [aria-pressed="true"])`,
    )
    .first()
    .waitFor();
// Where an element stands on the page, however far the page or a column of the
// frame has scrolled.
export const placed = (locator) =>
  locator.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    let scrolled = 0;
    for (let up = element.parentElement; up; up = up.parentElement)
      scrolled += up.scrollTop;
    return { x, y: y + scrolled, width, height };
  });
export const shot = async (t, name) => {
  await guide(t, name);
  await t.page.screenshot({ path: `${output}/${name}-${t.size[0]}.png` });
};
export const noOverflow = async (t, label) => {
  const overflow = await t.page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 0, `${label} ${t.size[0]} is ${overflow}px too wide`);
};
// Dolo marked Hollander Late after this page loaded.
export const samMarkedKim = (s) => {
  s.attendance.set("p1", {
    personId: "p1",
    status: "late",
    source: "app",
    by: "Dolo",
    byId: "dp2",
    at: now,
    deviceAt: null,
    sheetPlayed: null,
    disagreement: null,
    version: 4,
  });
  s.unseen.add("p1");
  s.revision = 5;
};
export const url = (path = "") =>
  `${origin}/apps/gameday${path}?guild=${guildId}`;

/** The same game with a lineup, the way the Lineup and Wrap-up steps need it. */
export const lineupGame = (overrides = {}) =>
  game("g1", {
    team: {
      id: "t1",
      name: "Ice Owls",
      logo: logo("#2f6fed"),
      minDressed: 8,
    },
    rollCall: { by: "Dolo", at: now },
    roster: {
      state: "published",
      revision: 3,
      slots: [
        ...slots,
        {
          slot: "L2C",
          personId: null,
          position: "C",
          line: 2,
          locked: false,
        },
      ],
      staged: 1,
      published: {
        at: now - 600,
        by: "Bombay",
        slots: slots.map((x) => ({ slot: x.slot, personId: x.personId })),
        open: [],
      },
    },
    alerts: [],
    method: "smart",
    leagueLinked: true,
    ...overrides,
  });
export const alert = (id, kind, more = {}) => ({
  id,
  kind,
  claimedBy: null,
  claimedById: null,
  claimedAt: null,
  slot: null,
  personId: null,
  suggest: null,
  ...more,
});
/** A step in the track. */
export const step = (t, key) => t.page.locator(`[data-step="${key}"]`);
const PLACES = { lineup: "Lineup", roll: "Roll call", after: "Wrap-up" };
/** The place a step of the game is, marked while it is the one open. */
export const openPlace = (t, key) =>
  t.page
    .getByRole("link", { name: PLACES[key], exact: true })
    .and(t.page.locator('[aria-current="page"]'))
    .filter({ visible: true });
export const row = (t, name) =>
  t.page.locator(".player-row-label", { hasText: name });

/** A layer by its name: a sheet on a phone or tablet, a pane beside the page at desktop. */
export const layer = (t, name) =>
  t.page
    .getByRole("dialog", { name, exact: true })
    .or(t.page.getByRole("region", { name, exact: true }));

/** Roll call's sweater: it marks. Named by first name, number and mark. */
export const sweater = (t, name) =>
  t.page.getByRole("group", { name: "Roll call" }).getByRole("button", {
    name: new RegExp(`^${name.split(" ").at(-1)}, \\d+, `),
  });
/** The list of players: beside the page on a desktop, behind "List" below, "Details" on Wrap-up. */
export const openList = async (t) => {
  const list = t.page.getByRole("list", { name: "Players" });
  const details = t.page.getByRole("button", { name: /^(List|Details)$/ });
  await list.or(details).first().waitFor();
  if (!(await list.isVisible())) await details.click();
  await list.waitFor();
  return list;
};
export const closeList = async (t) => {
  const sheet = t.page.getByRole("dialog", { name: "Players" });
  if (!(await sheet.isVisible())) return;
  await sheet.getByRole("button", { name: "Close" }).click();
  await sheet.waitFor({ state: "detached" });
};
/** One mark of a person's sheet. The sheet closes on it, so it is never seen chosen. */
export const markAs = (sheet, name) =>
  sheet.getByRole("radio", { name, exact: true }).click();
/** One person's sheet with every mark, by "Find player". */
export const findPlayer = async (t, name) => {
  await t.page.getByRole("button", { name: "Find player" }).click();
  await layer(t, "Find player").getByRole("button", { name }).click();
  const sheet = layer(t, name);
  await sheet.waitFor();
  return sheet;
};
