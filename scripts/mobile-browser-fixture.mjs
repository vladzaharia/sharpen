import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publicUrl } from "../src/hosts.ts";

export const digest = (...parts) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

export function phoneAgenda(app, guild, now, teams, entries) {
  const at = now * 1000;
  return {
    app,
    guild,
    teams,
    entries,
    scope: digest("hockey", guild, "200000000000000001"),
    zone: "America/Los_Angeles",
    at,
    from: at - 86400000,
    to: at + 45 * 86400000,
    expires: at + 12 * 3600000,
  };
}

export const userAgent = (product, platform) =>
  `Mozilla/5.0 SharpenNative/1 ${platform} ${product}${platform === "Android" ? " play" : ""}`;

export const button = (where, name) =>
  where.getByRole("button", { name, exact: true });

// The installed apps have no app chooser. Account actions must remain
// reachable in Settings, including when a phone has no calendar access.
export async function accountControls(page) {
  const general = page.getByRole("list", { name: "General", exact: true });
  await general.getByText("App color", { exact: true }).waitFor();
  await button(general, "Theme picker").click();
  const picker = page.getByRole("dialog", { name: "Theme picker" });
  await picker.getByRole("radio", { name: "Teal" }).check();
  await button(picker, "Cancel").click();
  await picker.waitFor({ state: "hidden" });
  await general.getByText("App color", { exact: true }).waitFor();
  const origin = new URL(page.url()).origin;
  for (const [name, path] of [
    ["Report a user or content", "/signin?report=abuse"],
    ["Delete account", "/signin?delete=account"],
  ]) {
    const link = page.getByRole("link", { name, exact: true });
    assert.equal(
      await link.evaluate((n) => n.href),
      new URL(publicUrl(path, origin), origin).href,
    );
  }
  const blocks = `${origin}/api/people/blocks**`;
  const api = (route) =>
    route.fulfill({
      json: { players: [], blocked: [{ id: "block-1", name: "Sam", at: 1 }] },
    });
  await page.route(blocks, api);
  try {
    await button(page, "Blocked people").click();
    const list = page.getByRole("dialog", { name: "Blocked people" });
    await button(list, "Unblock Sam").click();
    await page.getByRole("dialog", { name: "Unblock Sam?" }).waitFor();
    await page.keyboard.press("Escape");
    await button(list, "Unblock Sam").waitFor();
    await button(list, "Close").click();
    await list.waitFor({ state: "hidden" });
  } finally {
    await page.unroute(blocks, api);
  }
}

// iOS replies to postMessage. Android posts the serialized reply back to the
// requesting document. Both paths run the production bridge and planner.
export async function installPhone(page, origin, platform, agenda) {
  const { app, guild, scope, at } = agenda;
  await page.route(`${origin}/api/${app}/device**`, (route) => {
    assert.equal(route.request().method(), "GET");
    assert.equal(
      new URL(route.request().url()).searchParams.get("guild"),
      guild,
    );
    return route.fulfill({ json: agenda });
  });
  await page.addInitScript(
    ({ platform, app, scope, at }) => {
      const features = [
        "calendar",
        "alerts",
        "background",
        "directions",
        "save",
        "follow",
        "search",
      ];
      if (platform === "iOS") features.push("drive");
      if (app === "player") {
        features.push("conflicts", "wake");
        if (platform === "Android") features.push("clock");
        if (platform === "iOS") features.push("reminders");
      } else features.push("print");
      const state = { features, calendar: false, alerts: false, alarms: [] };
      window.phoneCalls = [];
      window.phoneState = state;
      const reply = (wire) => {
        const command = JSON.parse(wire);
        const { id, action, enabled, plan, time, snapshot, ranges } = command;
        if (
          command.v !== 1 ||
          typeof id !== "string" ||
          (action === "sync" ? snapshot.scope : command.scope) !== scope
        ) {
          throw new Error("Unexpected phone scope or command");
        }
        window.phoneCalls.push(command);
        const data = { v: 1, id, ok: true };
        if (action === "sync" && window.syncResult) {
          Object.assign(data, window.syncResult);
        } else if (action === "conflicts" && window.conflictError) {
          data.ok = false;
          data.error = window.conflictError;
        } else if (action === "conflicts") {
          // For the public ice search, only the longer goalie trip conflicts.
          const overlap = ranges.length > 1 ? ranges[1] : ranges[0];
          data.busy = overlap ? [overlap.id] : [];
        } else if (action === "drive" && window.driveError) {
          data.ok = false;
          data.error = window.driveError;
        } else if (action === "drive") {
          data.driveMinutes = 35;
          data.estimatedAt = at;
        } else if (action === "wake" && platform === "iOS") {
          state.alarms = state.alarms.filter((a) => a.plan !== plan);
          if (enabled) state.alarms.push({ plan, time });
        } else if (action === "follow") {
          state.following = enabled ? plan : undefined;
        } else if (typeof enabled === "boolean") state[action] = enabled;
        return JSON.stringify({ ...state, ...data });
      };
      if (platform === "iOS") {
        window.webkit = {
          messageHandlers: {
            sharpenDevice: { postMessage: async (wire) => reply(wire) },
          },
        };
      } else {
        window.sharpenDevice = {
          postMessage(wire) {
            const data = reply(wire);
            queueMicrotask(() =>
              this.onmessage(new MessageEvent("message", { data })),
            );
          },
        };
      }
    },
    { platform, app, scope, at },
  );
}

export async function command(page, action) {
  const received = await page.waitForFunction(
    (name) => window.phoneCalls.findLast((c) => c.action === name),
    action,
  );
  return received.jsonValue();
}
