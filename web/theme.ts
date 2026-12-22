import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  canChoosePack,
  type IconPack,
  iconPacks,
  interfaceMark,
  launcherIcon,
} from "../src/core/app-icons";
import { APP_MARK_ACCENTS, interfaceMarkPath } from "../src/core/app-names";
import {
  availableEditions,
  nextUnlock,
  prideStripe,
} from "../src/core/editions";
import { entryApp } from "../src/core/sweater";
import {
  isTheme,
  type Preference,
  type Product,
  readTheme,
  startingTeam,
  type TeamPalette,
  type Theme,
  themeCookie,
  themeVariables,
} from "../src/core/theme";
import { internalPath } from "../src/hosts";
import { pageLook } from "../src/shell/look";
import { volumeOf } from "../src/shell/volume";
import { installed, send } from "./apps/device/bridge";

type Choices = Record<Preference, Theme> & { pack: IconPack };
type Draft = Partial<Choices>;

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
function saveTheme(choice: Theme) {
  temporaryTheme = undefined;
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: Safari lacks the Cookie Store API.
    document.cookie = themeCookie(choice, new URL(location.href));
    if (currentTheme() === choice) return;
  } catch {}
  temporaryTheme = choice;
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
  const theme = currentTheme();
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
  choice: Theme;
  /** Null where there is no team, undefined until somebody knows. */
  team?: TeamPalette | null;
};
let shown: Look | undefined;
let previous: string[] = [];

/** The attributes the Worker wrote, again: a page can come from a service
 * worker or change its app, its volume and its theme without a request. */
function applyLook(
  look: Look,
  path = internalPath(new URL(location.href)),
  search = location.search,
) {
  const { app, choice, team } = look;
  shown = look;
  const root = document.documentElement;
  const { attributes, ground, darkFill } = pageLook(
    app,
    volumeOf(app, path, search),
    choice,
    team,
  );
  for (const [name, value] of Object.entries(attributes))
    root.setAttribute(name, value);
  if (!attributes["data-scheme"]) root.removeAttribute("data-scheme");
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
      team === undefined ? startingTeam : (team ?? undefined),
    );
    if (marks.get(id) !== src) {
      marks.set(id, src);
      changed = true;
    }
  }
  if (changed) for (const listener of listeners) listener();
}

/** A place in the same app can speak more quietly, such as its settings. */
export function followVolume(path: string, search: string) {
  if (shown) applyLook(shown, path, search);
}

/** Clear team colors before a new workspace is checked. */
export function resetTheme() {
  const url = new URL(location.href);
  const app = entryApp(internalPath(url) + url.search) ?? "launcher";
  applyLook({ app, choice: currentTheme() });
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
  const [preview, setPreview] = useState<Draft>();
  const pack = preview?.pack ?? saved.pack;
  const [differentClub, setDifferentClub] = useState(false);
  const known = differentClub ? undefined : activeTeam;
  const team = known ?? undefined;
  const choice = preview?.theme ?? saved.theme;
  const icon = preview?.icon ?? saved.icon;
  useLayoutEffect(() => {
    applyLook({ app, choice, team: known });
  }, [app, choice, known]);
  useLayoutEffect(() => resetTheme, []);
  useEffect(() => {
    const refresh = () => {
      setSaved(preferences(device));
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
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
    preview,
    setPreview,
    setDifferentClub,
    async save(changes: Draft) {
      if (
        (changes.theme && !isTheme(changes.theme)) ||
        (changes.icon && !isTheme(changes.icon))
      )
        return "This edition isn’t available yet.";
      if (changes.icon) {
        if (!canChangeIcon) return "App icons aren’t available on this phone.";
        const reply = await send({
          action: "icon",
          icon: launcherIcon(app, changes.icon, team, pack).name,
        });
        if (!reply.ok) return "The app icon didn’t change. Try again.";
        saveDeviceChoice(iconKey(app), changes.icon);
        if (changes.pack && canChoosePack(changes.icon))
          saveDeviceChoice(packKey(app), changes.pack);
      }
      if (changes.theme) saveTheme(changes.theme);
      setSaved((last) => ({
        theme: changes.theme ?? last.theme,
        icon: changes.icon ?? last.icon,
        pack: changes.icon && canChoosePack(changes.icon) ? pack : last.pack,
      }));
    },
  };
}
