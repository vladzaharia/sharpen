// Files of the page and of the film, by script tag: the page opens by double click.
import type { StyleName } from "../../src";
import { STYLES } from "../../src";

/** The folder of the page itself, whoever has opened its script. */
export const HERE = new URL(".", (document.currentScript as HTMLScriptElement).src).href;
/** This look, or while it has no file for him the first that has. */
export const fit = (style: StyleName, kind: "skater" | "goalie"): StyleName =>
  ready(style, kind) ? style : ((Object.keys(STYLES) as StyleName[]).find((one) => ready(one, kind)) ?? "playbook");

const WORLD = new URL("../", HERE).href;

declare global {
  interface Window {
    FIGURE_FILES?: Record<string, string>;
    HL_DATA?: unknown;
    HL_LIST?: { name: string; title: string }[];
  }
}

export const script = (src: string) =>
  new Promise<void>((done, fail) => {
    const one = document.createElement("script");
    one.src = src;
    one.onload = () => {
      one.remove();
      done();
    };
    one.onerror = () => {
      one.remove();
      fail(new Error(src));
    };
    document.head.append(one);
  });

export const has = (name: string) => __FILES__.includes(name);
export async function get(name: string): Promise<ArrayBuffer> {
  if (!has(name)) throw new Error(name);
  // What comes from the film lies apart from what is ours.
  await script(`${HERE}${name.startsWith("film/") ? "" : "models/"}${name}.js?${__STAMP__}`);
  const text = window.FIGURE_FILES?.[name] as string;
  delete window.FIGURE_FILES?.[name];
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

/** Whether everything a style needs is there. */
export function ready(style: StyleName, kind: "skater" | "goalie") {
  const { model, shade } = STYLES[style];
  return has(`${model}-${kind}.glb`) && (model === "real" || has(`${model}-sweater.json`)) && (shade !== "glass" || has("bones.glb"));
}

export const film = (name: string) => WORLD + name;
/** A record of the film; the caller keeps it. */
export async function record<T>(src: string): Promise<T> {
  // The Replay page keeps its own record under the same name.
  const before = window.HL_DATA;
  await script(src);
  const data = window.HL_DATA as T;
  window.HL_DATA = before;
  return data;
}
export const records = async () => {
  try {
    await script(`${WORLD}view/data/list.js`);
    return (window.HL_LIST ?? []).map((one) => one.name);
  } catch {
    return [];
  }
};
