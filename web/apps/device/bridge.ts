import { APP_NAMES } from "../../../src/core/app-names";
import { nativeClient } from "../../../src/core/native-client";
import type { DeviceApp, Snapshot } from "../../../src/mobile/model";
import type { CheckRange } from "../../../src/mobile/planner";
import type { HealthWorkout } from "../../../src/training/timing";
import { forgetClipWords } from "../hone/clip-keep";
import { forgetRemarks } from "../hone/remark-keep";
import { forgetHistory } from "../sharpening/history-keep";
import {
  BAR_TRAINING,
  forgetCalendarChecks,
  forgetStrideTeams,
  forgetTripNames,
  forgetWasOn,
  HOME_CLOTH,
  markTurnedOff,
} from "./privacy";

export const features = [
  "calendar",
  "alerts",
  "background",
  "search",
  "conflicts",
  "save",
  "directions",
  "print",
  "wake",
  "clock",
  "wakeReminder",
  "follow",
  "scheduleFollow",
  "gameDay",
  "teamFollow",
  "widget",
  "widgetSchedule",
  "widgetTraining",
  "widgetKit",
  "widgetRoll",
  "drive",
  "reminders",
  "workout",
  "training",
  "feel",
] as const;
export type Feature = (typeof features)[number];
// Older Rally installations may still advertise personal player actions.
export function availableInApp(app: DeviceApp, action: Feature) {
  return (
    app === "player" ||
    ![
      "training",
      "workout",
      "drive",
      "conflicts",
      "clock",
      "wake",
      "wakeReminder",
      "reminders",
      "widgetKit",
    ].includes(action)
  );
}
export function widgetChoices(
  app: DeviceApp,
  supports: (name: Feature) => boolean,
) {
  // Only newer Android launchers advertise the individual pin actions.
  const choices: { value: Feature; label: string }[] = [
    { value: "widget", label: "Next game" },
    { value: "widgetSchedule", label: "Schedule" },
    {
      value: "widgetTraining",
      label: app === "player" ? "Training" : "Practice",
    },
    app === "player"
      ? { value: "widgetKit", label: "My kit" }
      : { value: "widgetRoll", label: "Roll call" },
  ];
  return choices.filter(({ value }) => supports(value));
}

type FailureCode =
  | "denied"
  | "unsupported"
  | "cancelled"
  | "failed"
  | "stale"
  | "unavailable"
  | "managed";
export type Reply = {
  result?: import("../../../src/training/watch").WatchResult;
  ok: boolean;
  /** The current plan was saved even if Calendar or another optional service failed. */
  accepted?: boolean;
  error?: FailureCode;
  features?: Feature[];
  calendar?: boolean;
  alerts?: boolean;
  background?: boolean;
  search?: boolean;
  following?: string;
  reminders?: boolean;
  driveMinutes?: number;
  estimatedAt?: number;
  alarms?: { plan: string; time: number; reminder?: boolean }[];
  busy?: string[];
};
type DeviceCommand =
  | { action: "icon"; icon?: string }
  | { action: "sync"; snapshot: Snapshot }
  | ({ action: "clear" } & ClearOptions)
  | { action: "confirmed" }
  | { action: "share"; url: string }
  | {
      action: Feature;
      scope: string;
      enabled?: boolean;
      training?: import("../../../src/training/watch").TrainingRequest;
      workout?: HealthWorkout;
      ranges?: CheckRange[];
      plan?: string;
      time?: number;
    };
type Port = {
  postMessage: (message: string) => unknown;
  onmessage?: (event: MessageEvent) => void;
};
type Host = Window & {
  webkit?: { messageHandlers?: { sharpenDevice?: Port } };
  sharpenDevice?: Port;
};
const native = () =>
  typeof window !== "undefined" && window.self === window.top
    ? (window as Host)
    : undefined;
const channel = () => {
  const host = native();
  const ios = host?.webkit?.messageHandlers?.sharpenDevice;
  const port = ios ?? host?.sharpenDevice;
  if (port && typeof port.postMessage === "function")
    return { port, ios: !!ios };
};

export function installed(app: DeviceApp) {
  return (
    !!channel() && nativeClient(navigator.userAgent)?.product === APP_NAMES[app]
  );
}

const errors = new Set<FailureCode>([
  "denied",
  "unsupported",
  "cancelled",
  "failed",
  "stale",
  "unavailable",
  "managed",
]);
export function failureText(reason?: FailureCode, action?: Feature) {
  switch (reason) {
    case "managed":
      return "Another phone keeps this calendar. Turn it off there first";
    case "denied":
      if (action === "calendar" || action === "conflicts" || action === "save")
        return "Allow calendar access in your device’s settings.";
      if (action === "alerts")
        return "Allow notifications in your device’s settings.";
      if (action === "reminders")
        return "Allow access to Reminders in your device’s settings.";
      return "Check this app’s permissions in your device’s settings.";
    case "unsupported":
      return "Update the app to use this feature.";
    case "unavailable":
      return "Unavailable on this phone.";
    case "stale":
      return "Plans changed. Try again";
    case "cancelled":
      return "";
    default:
      return "Couldn’t update this phone.";
  }
}

export type Feel = "tick" | "light" | "success" | "time" | "failure";

const waiting = new Map<string, (reply: Reply) => void>();
// What the installed app last said it can do.
let advertised: readonly Feature[] = [];
function receive(input: unknown) {
  if (typeof input !== "string" || input.length > 100_000) return;
  try {
    const data = JSON.parse(input);
    if (
      data?.v !== 1 ||
      typeof data.id !== "string" ||
      typeof data.ok !== "boolean"
    )
      return;
    const done = waiting.get(data.id);
    if (!done) return;
    if (Array.isArray(data.features))
      advertised = features.filter((action) => data.features.includes(action));
    done({
      ok: data.ok,
      result:
        typeof data.result?.id === "string" &&
        /^[a-f0-9-]{36}$/i.test(data.result.id) &&
        ["hockey", "strength"].includes(data.result.recipe?.kind)
          ? data.result
          : undefined,
      accepted: data.accepted === true,
      error: errors.has(data.error) ? data.error : undefined,
      features: Array.isArray(data.features) ? [...advertised] : undefined,
      calendar: typeof data.calendar === "boolean" ? data.calendar : undefined,
      alerts: typeof data.alerts === "boolean" ? data.alerts : undefined,
      background:
        typeof data.background === "boolean" ? data.background : undefined,
      search: typeof data.search === "boolean" ? data.search : undefined,
      following:
        typeof data.following === "string" ? data.following : undefined,
      reminders:
        typeof data.reminders === "boolean" ? data.reminders : undefined,
      driveMinutes:
        Number.isInteger(data.driveMinutes) &&
        data.driveMinutes > 0 &&
        data.driveMinutes <= 360
          ? data.driveMinutes
          : undefined,
      estimatedAt:
        Number.isSafeInteger(data.estimatedAt) &&
        data.estimatedAt > 0 &&
        data.estimatedAt < 8640000000000000
          ? data.estimatedAt
          : undefined,
      alarms:
        Array.isArray(data.alarms) &&
        data.alarms.every(
          (a: { plan?: unknown; time?: unknown; reminder?: unknown }) =>
            a &&
            typeof a.plan === "string" &&
            /^[A-Za-z0-9_-]{1,100}$/.test(a.plan) &&
            typeof a.time === "number" &&
            Number.isSafeInteger(a.time) &&
            a.time > 0 &&
            a.time < 8640000000000000 &&
            (a.reminder === undefined || typeof a.reminder === "boolean"),
        )
          ? data.alarms
          : undefined,
      busy:
        Array.isArray(data.busy) &&
        data.busy.every((id: unknown) => typeof id === "string")
          ? data.busy
          : undefined,
    });
  } catch {
    /* Ignore malformed replies and leave the request's timeout in place. */
  }
}

/** Both platforms reply only to the requesting document. No general window messages. */
export function send(command: DeviceCommand): Promise<Reply> {
  const target = channel();
  if (!target) return Promise.resolve({ ok: false, error: "unsupported" });
  const id = crypto.randomUUID();
  const message = JSON.stringify({ v: 1, id, ...command });
  return new Promise((resolve) => {
    const done = (reply: Reply) => {
      window.clearTimeout(timer);
      waiting.delete(id);
      resolve(reply);
    };
    const fail = () => done({ ok: false, error: "failed" });
    // iOS can keep the reply pending while its icon confirmation is on
    // screen. The WebKit promise owns that interaction until dismissal.
    const confirmation =
      target.ios &&
      ((command.action === "icon" && command.icon) ||
        command.action === "workout" ||
        (command.action === "training" && !!command.training?.offer));
    const timer = confirmation
      ? undefined
      : window.setTimeout(
          fail,
          command.action === "clear"
            ? // Removing the site's data takes longer, and the next person waits for it.
              command.signedOut || command.otherPerson
              ? 10000
              : 1500
            : command.action === "icon"
              ? 8000
              : command.action === "share"
                ? 1500
                : 120000,
        );
    waiting.set(id, done);
    try {
      if (target.ios)
        void Promise.resolve(target.port.postMessage(message)).then((input) => {
          receive(input);
          if (waiting.has(id)) fail();
        }, fail);
      else {
        target.port.onmessage = (event) => receive(event.data);
        target.port.postMessage(message);
      }
    } catch {
      fail();
    }
  });
}

/** Android's web view cannot share by itself, so its app opens the share sheet. Only the
 * page's address goes over, without what somebody typed into a search. */
export async function sharePage(page: string) {
  const target = channel();
  if (!target || target.ios) return false;
  const link = new URL(page);
  link.searchParams.delete("q");
  return (await send({ action: "share", url: link.href })).ok;
}

/** Nothing waits for a touch, and an app that never offered it is not asked. */
/** The installed app can make the phone move. */
export const feels = () => !!channel() && advertised.includes("feel");

export function sendFeel(kind: Feel) {
  const target = channel();
  if (!target || !advertised.includes("feel")) return;
  const sent = target.port.postMessage(
    JSON.stringify({ v: 1, id: crypto.randomUUID(), action: "feel", kind }),
  );
  if (target.ios) void Promise.resolve(sent).catch(() => {});
}

export type ClearOptions = {
  signedOut?: boolean;
  revoked?: boolean;
  scope?: string;
  /** Someone else is signed in now; the app drops what the site stored. */
  otherPerson?: boolean;
};

/** Whether the app has yet to confirm a clear of the site's data; nothing of whose it was. */
const OWED = "sharpen-clear-owed";
const owed = {
  get(): boolean {
    try {
      return localStorage.getItem(OWED) !== null;
    } catch {
      return false;
    }
  },
  set(still: boolean) {
    try {
      if (still) localStorage.setItem(OWED, "1");
      else localStorage.removeItem(OWED);
    } catch {
      // Without web storage the app still gets this one message.
    }
  },
};

let clears = 0;
const watching = new Set<() => void>();
const count = (change: number) => {
  clears += change;
  for (const run of watching) run();
};
/** Whether the app is removing the site's data: what the page stores now would go with it. */
export const siteClear = {
  get: () => clears > 0,
  subscribe(run: () => void) {
    watching.add(run);
    return () => void watching.delete(run);
  },
};

/** Has the app remove the site's data, and notes that until it says so. */
async function clearSite(options: ClearOptions) {
  owed.set(true);
  count(1);
  const { ok } = await send({ action: "clear", ...options });
  count(-1);
  if (ok) owed.set(false);
}

export async function clearDevice(options: ClearOptions = {}) {
  if (options.signedOut || options.revoked) {
    try {
      forgetCalendarChecks(
        localStorage,
        options.signedOut ? undefined : options.scope,
      );
      // A revocation that names no account takes every account's.
      forgetTripNames(
        localStorage,
        options.signedOut ? undefined : options.scope,
      );
      if (options.signedOut) {
        forgetStrideTeams(localStorage);
        localStorage.removeItem(HOME_CLOTH);
        localStorage.removeItem(BAR_TRAINING);
      }
    } catch {
      // Unavailable web storage must never block revocation on the device.
    }
    try {
      if (options.signedOut) {
        forgetRemarks(sessionStorage);
        forgetClipWords(sessionStorage);
        forgetHistory(sessionStorage);
      }
    } catch {
      // As above.
    }
  }
  if (!channel()) return;
  try {
    // Lost access takes the record; every other clear keeps it to offer again.
    if (options.revoked) forgetWasOn(localStorage, options.scope);
    markTurnedOff(localStorage);
  } catch {
    // As above.
  }
  if (options.signedOut || options.otherPerson) await clearSite(options);
  else await send({ action: "clear", ...options });
}

/**
 * Clears the app for another person. Where something of theirs is `kept` on the
 * phone, only the app's own plans go: the page removed the other one's part itself.
 */
export async function clearForOther(kept: boolean) {
  if (!channel()) return;
  try {
    markTurnedOff(localStorage);
  } catch {
    // Unavailable web storage must never block the clear.
  }
  if (!kept) return clearSite({ otherPerson: true });
  owed.set(true);
  if ((await send({ action: "clear" })).ok) owed.set(false);
}

/**
 * Sends a clear again that the app never confirmed, never as `signedOut`: that
 * was said when it happened, and by now a session may be good.
 */
export async function repeatClear(kept: boolean) {
  if (owed.get()) await clearForOther(kept);
}

/**
 * The server has confirmed who is signed in and the page has removed what was
 * anybody else's. Apps that do not know the message refuse it.
 */
export function sessionConfirmed() {
  if (channel()) void send({ action: "confirmed" });
}
