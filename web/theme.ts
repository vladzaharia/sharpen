import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "../packages/ui/src/toast";
import {
  type IconPack,
  iconPacks,
  interfaceMark,
  launcherIcon,
} from "../src/core/app-icons";
import { APP_MARK_ACCENTS, interfaceMarkPath } from "../src/core/app-names";
import {
  availableEditions,
  EDITIONS,
  type Edition,
  nextUnlock,
  prideStripe,
} from "../src/core/editions";
import {
  chosen,
  drawnDay,
  holidayKey,
  holidayOn,
  marked,
  soon,
  today,
  worn,
} from "../src/core/holidays";
import { entryApp } from "../src/core/sweater";
import {
  holidayCookie,
  isTheme,
  type Preference,
  type Product,
  readHolidayMark,
  readTheme,
  startingTeam,
  type TeamPalette,
  type Theme,
  themeCookie,
  themeVariables,
} from "../src/core/theme";
import { internalPath } from "../src/hosts";
import { pageLook } from "../src/shell/look";
import { themeSheet } from "../src/shell/theme-sheet";
import { volumeOf } from "../src/shell/volume";
import { installed, send } from "./apps/device/bridge";
import { keepThemes, putOn, wear } from "./themes/wear";

type Choices = Record<Preference, Theme> & { pack: IconPack };
/** The two cookies as they were, so that Undo can put them back. */
type Standing = { theme: Theme; mark: string | null };
type Draft = Partial<Choices> & { standing?: Standing };

// The theme travels between product hosts. An installed app's launcher
// choices belong to that product on that device.
let temporaryTheme: Theme | undefined;
function currentTheme(): Theme {
  if (temporaryTheme) return temporaryTheme;
  try {
    return readTheme(document.cookie);
  } catch {
    return "app";
  }
}
function writeCookie(cookie: string) {
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: Safari lacks the Cookie Store API.
    document.cookie = cookie;
  } catch {}
}
function saveTheme(choice: Theme) {
  temporaryTheme = undefined;
  writeCookie(themeCookie(choice, new URL(location.href)));
  if (currentTheme() !== choice) temporaryTheme = choice;
}

let temporaryMark: string | undefined;
function currentMark() {
  if (temporaryMark) return temporaryMark;
  try {
    return readHolidayMark(document.cookie);
  } catch {
    return null;
  }
}
function saveMark(mark: string) {
  temporaryMark = undefined;
  writeCookie(holidayCookie(mark, new URL(location.href)));
  if (currentMark() !== mark) temporaryMark = mark;
}

// The day this visit is dressed for. It is read at the start, which needs no
// signal, and moves only when the app comes back on another day.
let day: ReturnType<typeof today> | undefined;
let lastSeen: typeof day;
/** Room for a slow load and a clock that is a little off. */
const JUST_DRAWN = 10 * 60_000;
const deviceDay = () =>
  today(Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now());
const visitDay = () => {
  if (day) return day;
  lastSeen = deviceDay();
  // Without a document there is no page that was drawn for a day.
  const drawn =
    typeof document === "undefined" ? {} : document.documentElement.dataset;
  day =
    Math.abs(Date.now() - Number(drawn.drawn)) < JUST_DRAWN
      ? drawnDay({
          device: lastSeen,
          choice: currentTheme(),
          mark: currentMark(),
          theme: drawn.theme,
          day: drawn.thDay,
        })
      : lastSeen;
  return day;
};
/** Whether coming back found another holiday. */
function wake() {
  const now = deviceDay();
  if (lastSeen && now.equals(lastSeen)) return false;
  lastSeen = now;
  if (!holidayOn(now)) return false;
  const was = dressed().holiday;
  day = now;
  const is = dressed().holiday;
  return !!is && (!was || holidayKey(was) !== holidayKey(is));
}
function dressed() {
  return worn({
    choice: currentTheme(),
    mark: currentMark(),
    date: visitDay(),
  });
}

/** Sent to every place that shows the look when the holiday is turned off. */
const CHANGED = "sharpen:theme";

/** The first line of a holiday, four words at most. */
export function announceHoliday() {
  // After the commit's effects: the toast's viewport listens from one of them.
  queueMicrotask(tellHoliday);
}
function tellHoliday() {
  const { holiday, tell, day: edge } = dressed();
  if (!holiday || !tell) return;
  const date = visitDay();
  const ending = date.equals(holiday.last) && edge !== "first";
  saveMark(marked(currentMark(), date, ending ? "last" : "seen"));
  toast(holidayLine(holiday.id, ending), "neutral", {
    undo: () => {
      saveMark(marked(currentMark(), date, "off"));
      window.dispatchEvent(new Event(CHANGED));
    },
  });
}

/** Four words at most. */
function holidayLine(id: Edition, ending: boolean) {
  const { label } = EDITIONS[id];
  if (!ending) return id === "pride" ? "Pride, all June" : label;
  const line = `Last day of ${label}`;
  return line.split(" ").length > 4 ? `${label} ends` : line;
}

const iconKey = (app: Product) => `sharpen.icon.${app}`;
const packKey = (app: Product) => `sharpen.icon-pack.${app}`;
const temporary = new Map<string, string>();
function deviceChoice(key: string) {
  if (temporary.has(key)) return temporary.get(key);
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function saveDeviceChoice(key: string, choice: string) {
  try {
    localStorage.setItem(key, choice);
    temporary.delete(key);
  } catch {
    temporary.set(key, choice);
  }
}
function preferences(device?: Product): Choices {
  const { theme } = dressed();
  if (!device) return { theme, icon: "app", pack: "enamel" };
  let icon = deviceChoice(iconKey(device));
  if (icon == null) {
    // Retain the selection on phones that predate per-app storage.
    try {
      icon = readTheme(document.cookie, "icon");
    } catch {}
  }
  const pack = deviceChoice(packKey(device));
  return {
    theme,
    icon: isTheme(icon) ? icon : "app",
    pack:
      pack && Object.hasOwn(iconPacks, pack) ? (pack as IconPack) : "enamel",
  };
}

// Marks also appear outside the active header, in sheets and other portals.
// Subscribe to the same document-wide preview as the CSS palette.
const marks = new Map<Product, string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useInterfaceMark(app: Product = "launcher") {
  const original = () => interfaceMarkPath(app, "snow");
  return useSyncExternalStore(
    subscribe,
    () => marks.get(app) ?? original(),
    original,
  );
}

type Look = {
  app: Product;
  /** Null where there is no team, undefined until somebody knows. */
  team?: TeamPalette | null;
};
let shown: Look | undefined;
let previous: string[] = [];

const hereWithQuery = () =>
  internalPath(new URL(location.href)) + location.search;

/** The attributes the Worker wrote, again: a page can come from a service
 * worker or change its app, its volume and its theme without a request. */
function applyLook(look: Look, path = hereWithQuery()) {
  const { app, team } = look;
  shown = look;
  const dress = dressed();
  const choice = dress.theme;
  const root = document.documentElement;
  const { attributes, ground, darkFill } = pageLook(
    app,
    volumeOf(app, path),
    dress,
    team,
  );
  for (const [name, value] of Object.entries(attributes))
    root.setAttribute(name, value);
  for (const name of [
    "data-scheme",
    "data-worn",
    "data-worn-scheme",
    "data-th-day",
  ] as const)
    if (!attributes[name]) root.removeAttribute(name);
  const wearing = attributes["data-worn"];
  wear(wearing, themeSheet(wearing));
  keepThemes([wearing, ...soon(deviceDay())]);
  if (choice === "pride")
    root.style.setProperty("--pride-marker", `url("${prideStripe}")`);
  else root.style.removeProperty("--pride-marker");
  root.toggleAttribute("data-dark-fill", darkFill);
  // The style sheet knows every theme but a team's.
  const own =
    choice.startsWith("team") && team !== undefined
      ? themeVariables(app, choice, team ?? undefined)
      : {};
  for (const name of previous)
    if (!(name in own)) root.style.removeProperty(name);
  previous = Object.keys(own);
  for (const [name, value] of Object.entries(own))
    root.style.setProperty(name, value);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", ground);

  let changed = false;
  for (const id of Object.keys(APP_MARK_ACCENTS) as Product[]) {
    const src = interfaceMark(
      id,
      choice,
      team === undefined ? startingTeam(choice) : (team ?? undefined),
    );
    if (marks.get(id) !== src) {
      marks.set(id, src);
      changed = true;
    }
  }
  if (changed) for (const listener of listeners) listener();
}

/** A place in the same app can speak more quietly, such as its settings. */
export function followVolume(path: string) {
  if (shown) applyLook(shown, path);
}

/** Clear team colors before a new workspace is checked. */
export function resetTheme() {
  const url = new URL(location.href);
  const app = entryApp(internalPath(url) + url.search) ?? "launcher";
  applyLook({ app });
}

export type ProductTheme = ReturnType<typeof useProductTheme>;

function useEditions() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      const at = Date.now();
      setNow(at);
      const next = nextUnlock(at);
      // Sleep through a release while the app is backgrounded. Wake on
      // resume, or at the next opening time while the app stays visible.
      if (next !== undefined && !document.hidden)
        timer = window.setTimeout(refresh, Math.min(next - at, 2_147_483_647));
    };
    refresh();
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return { now, editions: availableEditions(now) };
}

export function useProductTheme(app: Product, activeTeam?: TeamPalette | null) {
  const releases = useEditions();
  const device =
    (app === "player" || app === "gameday") && installed(app) ? app : undefined;
  const [iconApp, setIconApp] = useState<Product>();
  const canChangeIcon = !!device && iconApp === device;
  useEffect(() => {
    if (!device) return;
    let current = true;
    void send({ action: "icon" }).then((reply) => {
      if (current) setIconApp(reply.ok ? device : undefined);
    });
    return () => {
      current = false;
    };
  }, [device]);
  const [saved, setSaved] = useState(() => preferences(device));
  const [differentClub, setDifferentClub] = useState(false);
  const known = differentClub ? undefined : activeTeam;
  const team = known ?? undefined;
  const { theme: choice, icon, pack } = saved;
  // The first and the last day have edges of their own.
  const edge = dressed().day;
  // biome-ignore lint/correctness/useExhaustiveDependencies: applyLook reads the chosen theme's cookie
  useLayoutEffect(() => {
    applyLook({ app, team: known });
  }, [app, choice, known, edge]);
  useLayoutEffect(() => resetTheme, []);
  useEffect(() => {
    const refresh = () => {
      const came = !document.hidden && wake();
      setSaved(preferences(device));
      if (came) announceHoliday();
    };
    window.addEventListener(CHANGED, refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener(CHANGED, refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [device]);
  return {
    ...releases,
    canChangeIcon,
    pack,
    app,
    team,
    choice,
    icon,
    standing: { theme: currentTheme(), mark: currentMark() } as Standing,
    holiday: holidayOn(visitDay()),
    setDifferentClub,
    async save(changes: Draft) {
      if (
        (changes.theme && !isTheme(changes.theme)) ||
        (changes.icon && !isTheme(changes.icon))
      )
        return "This edition isn’t available yet.";
      // The colors first: a phone that refuses an icon keeps them all the same.
      if (changes.theme) {
        const { theme } = changes;
        const kept = chosen({
          theme,
          mark: currentMark(),
          date: visitDay(),
        });
        if (kept.theme) saveTheme(kept.theme);
        if (kept.mark) saveMark(kept.mark);
        setSaved((last) => ({ ...last, theme }));
        putOn(theme);
      }
      // Undo puts both cookies back, whatever a choice wrote into them.
      if (changes.standing) {
        saveTheme(changes.standing.theme);
        saveMark(changes.standing.mark ?? "");
        const { theme } = dressed();
        setSaved((last) => ({ ...last, theme }));
      }
      if (changes.icon) {
        if (!canChangeIcon) return "App icons aren’t available on this phone.";
        const reply = await send({
          action: "icon",
          icon: launcherIcon(app, changes.icon, team, changes.pack ?? pack)
            .name,
        });
        if (!reply.ok) return "The icon didn’t change. Try again.";
        saveDeviceChoice(iconKey(app), changes.icon);
        if (changes.pack) saveDeviceChoice(packKey(app), changes.pack);
      }
      setSaved((last) => ({
        theme: last.theme,
        icon: changes.icon ?? last.icon,
        pack: (changes.icon && changes.pack) || last.pack,
      }));
    },
  };
}
