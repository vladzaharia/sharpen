import assert from "node:assert/strict";
import { createHash } from "node:crypto";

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
