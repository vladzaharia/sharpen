import { inflateSync } from "fflate";
import { type Finish, modelKey } from "../apps/hone/rig/looks";
import { openPlayer } from "../apps/hone/rig/player";

/** A script per model lets the private viewer run by double-click without
 * a web server or a file: fetch exception. Keys come from the asset list. */
const base = new URL(".", (document.currentScript as HTMLScriptElement).src);
const loads = new Map<string, Promise<ArrayBuffer>>();
type WindowFiles = Window & { honeRigFiles?: Record<string, string> };
export function folder(path: string) {
  return new URL(path, base).href;
}

export function bytes(name: string) {
  const started = loads.get(name);
  if (started) return started;
  const pending = new Promise<ArrayBuffer>((resolve, reject) => {
    const page = window as WindowFiles;
    page.honeRigFiles ??= {};
    const scripts = page.honeRigFiles;
    const tag = document.createElement("script");
    tag.src = folder(`packed/${name}.js`);
    tag.onerror = () => {
      loads.delete(name);
      tag.remove();
      reject(new Error("Couldn't open the model"));
    };
    tag.onload = () => {
      tag.remove();
      try {
        const text = atob(scripts[name] ?? "");
        delete scripts[name];
        const input = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++) input[i] = text.charCodeAt(i);
        const file = inflateSync(input);
        if (!file.byteLength) throw new Error("Missing model");
        resolve(file.buffer as ArrayBuffer);
      } catch (e) {
        loads.delete(name);
        reject(e);
      }
    };
    document.head.appendChild(tag);
  });
  loads.set(name, pending);
  return pending;
}

type Template = Awaited<ReturnType<typeof openPlayer>>;

export class Library {
  private entries = new Map<string, Promise<Template>>();
  private live = new Map<string, Template>();
  private closed = false;
  async get(style: Finish, goalie: boolean, distant: boolean) {
    const key = modelKey(style, goalie, distant);
    let opening = this.entries.get(key);
    if (!opening) {
      opening = bytes(key)
        .then((data) => openPlayer(data, goalie))
        .then((model) => {
          if (this.closed) model.dispose();
          else this.live.set(key, model);
          return model;
        })
        .catch((error) => {
          this.entries.delete(key);
          throw error;
        });
      this.entries.set(key, opening);
    }
    return opening;
  }
  dispose() {
    this.closed = true;
    for (const item of this.live.values()) item.dispose();
    this.live.clear();
    this.entries.clear();
  }
}
