import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  canChoosePack,
  type IconPack,
  iconColors,
  iconImage,
  iconPacks,
  launcherIcon,
} from "../src/core/app-icons";
import {
  APP_MARK_ACCENTS,
  APP_THEME,
  interfaceMarkPath,
} from "../src/core/app-names";
import {
  availableEditions,
  nextUnlock,
  prideStripe,
} from "../src/core/editions";
import { nativeClient } from "../src/core/native-client";
import { entryApp } from "../src/core/sweater";
import {
  isTheme,
  type Preference,
  type Product,
  productPalette,
  readTheme,
  type TeamPalette,
  type Theme,
  themeCookie,
} from "../src/core/theme";
import { internalPath } from "../src/hosts";
import { installed, send } from "./apps/device/bridge";

// Embedded browsers can reject cookies or silently ignore writes. Keep
// only the named choices in that window, including across route changes.
type Choices = Record<Preference, Theme>;
type Draft = Partial<Choices> & { pack?: IconPack };
const packKey = (app: Product) => `sharpen.icon-pack.${app}`;
function packFor(app: Product): IconPack {
  try {
    const value = localStorage.getItem(packKey(app));
    if (value && Object.hasOwn(iconPacks, value)) return value as IconPack;
  } catch {}
  return "enamel";
}
const temporary: Partial<Choices> = {};
function readPreference(key: Preference): Theme {
  if (temporary[key]) return temporary[key];
  try {
    return readTheme(document.cookie, key);
  } catch {
    return "app";
  }
}
function preferences(): Choices {
  return { theme: readPreference("theme"), icon: readPreference("icon") };
}
function savePreference(key: Preference, choice: Theme) {
  delete temporary[key];
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: Safari lacks the Cookie Store API.
    document.cookie = themeCookie(choice, new URL(location.href), key);
    if (readTheme(document.cookie, key) === choice) return;
  } catch {}
  temporary[key] = choice;
}

// Marks also appear outside the active header, in sheets and other portals.
// Subscribe to the same document-wide preview as the CSS palette.
const icons = new Map<Product, string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useProductIcon(app: Product = "launcher") {
  const original = () => interfaceMarkPath(app, "snow");
  return useSyncExternalStore(
    subscribe,
    () => icons.get(app) ?? original(),
    original,
  );
}

let previous: string[] = [];
function applyPalette(
  app: Product,
  choices: Choices,
  team?: TeamPalette,
  phonePack?: IconPack,
) {
  const root = document.documentElement;
  const colors = productPalette(app, choices.theme, team);
  const light = choices.theme === "team-light" && !!colors["--ground"];
  root.dataset.product = app;
  root.dataset.theme = choices.theme;
  if (choices.theme === "pride")
    root.style.setProperty("--pride-marker", `url("${prideStripe}")`);
  else root.style.removeProperty("--pride-marker");
  if (colors["--ground"]) root.dataset.scheme = light ? "light" : "dark";
  else delete root.dataset.scheme;
  root.toggleAttribute("data-dark-fill", colors["--primary-ink"] === "#fff");
  for (const token of previous)
    if (!(token in colors))
      root.style.removeProperty(`--palette${token.slice(1)}`);
  previous = Object.keys(colors);
  for (const [token, value] of Object.entries(colors))
    root.style.setProperty(`--palette${token.slice(1)}`, value);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", colors["--ground"] ?? APP_THEME);

  let changed = false;
  for (const id of Object.keys(APP_MARK_ACCENTS) as Product[]) {
    const custom = choices.icon !== "app" || light;
    const phone =
      phonePack && id === app
        ? launcherIcon(id, choices.icon, team, phonePack)
        : undefined;
    const src = iconImage(
      id,
      phone ?? (custom ? iconColors(id, choices.icon, team) : undefined),
    );
    if (icons.get(id) !== src) {
      icons.set(id, src);
      changed = true;
    }
  }
  if (changed) for (const listener of listeners) listener();
  const tab = document.querySelector<HTMLLinkElement>(
    'link[rel="icon"][type="image/svg+xml"]',
  );
  if (tab) {
    const href =
      choices.icon === "app" ? `/app-icons/${app}/favicon.svg` : icons.get(app);
    if (href && tab.getAttribute("href") !== href)
      tab.setAttribute("href", href);
  }
}

/** Clear team colors before a new workspace is checked. */
export function resetTheme() {
  const url = new URL(location.href);
  const app = entryApp(internalPath(url) + url.search) ?? "launcher";
  applyPalette(app, preferences());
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

export function useProductTheme(app: Product, activeTeam?: TeamPalette) {
  const releases = useEditions();
  const native =
    typeof navigator !== "undefined" && !!nativeClient(navigator.userAgent);
  const [canChangeIcon, setCanChangeIcon] = useState(!native);
  useEffect(() => {
    if (!native || (app !== "player" && app !== "gameday") || !installed(app))
      return;
    let current = true;
    void send({ action: "icon" }).then((reply) => {
      if (current) setCanChangeIcon(reply.ok);
    });
    return () => {
      current = false;
    };
  }, [app, native]);
  const [saved, setSaved] = useState(preferences);
  const [savedPack, setSavedPack] = useState<IconPack>(() => packFor(app));
  const [preview, setPreview] = useState<Draft>();
  const pack = preview?.pack ?? savedPack;
  const [differentClub, setDifferentClub] = useState(false);
  const team = differentClub ? undefined : activeTeam;
  const choice = preview?.theme ?? saved.theme;
  const icon = preview?.icon ?? saved.icon;
  useLayoutEffect(() => {
    applyPalette(
      app,
      { theme: choice, icon },
      team,
      native && canChangeIcon ? pack : undefined,
    );
  }, [app, choice, icon, team, pack, native, canChangeIcon]);
  useLayoutEffect(() => resetTheme, []);
  useEffect(() => {
    const refresh = () => {
      setSaved(preferences());
      if (native) setSavedPack(packFor(app));
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [app, native]);
  return {
    ...releases,
    native,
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
      if (changes.icon && native) {
        if (!canChangeIcon) return "App icons aren’t available on this phone.";
        const reply = await send({
          action: "icon",
          icon: launcherIcon(app, changes.icon, team, pack).name,
        });
        if (!reply.ok) return "The app icon didn’t change. Try again.";
        if (changes.pack && canChoosePack(changes.icon)) {
          setSavedPack(changes.pack);
          try {
            localStorage.setItem(packKey(app), changes.pack);
          } catch {}
        }
      }
      if (changes.theme) savePreference("theme", changes.theme);
      if (changes.icon) savePreference("icon", changes.icon);
      setSaved((last) => ({
        theme: changes.theme ?? last.theme,
        icon: changes.icon ?? last.icon,
      }));
    },
  };
}
