import { describe, expect, it } from "vitest";
import loader from "../apps/hone/replay/world/load.ts?raw";
import { decide, OFFLINE_APPS, type OfflineApp } from "./files";

const origins: Record<OfflineApp, string> = {
  player: "https://stride.sharpen.here",
  gameday: "https://rally.sharpen.here",
  sharpening: "https://grind.sharpen.here",
  admin: "https://frontoffice.sharpen.here",
  rinks: "https://sharpen.here",
  docs: "https://docs.sharpen.here",
};
const parts = [
  "head",
  "numbers",
  "paths",
  "clock",
  "shifts",
  "plays",
  "places&minute=0",
  "movement&minute=12",
  "body&minute=0",
];
/** The apps' own source, by path. */
const native = import.meta.glob<string>(
  [
    "../../ios/Shared/**/*.swift",
    "../../android/app/src/{main,direct}/java/**/*.java",
  ],
  { query: "?raw", import: "default", eager: true },
);

describe("A game's record without a signal", () => {
  it.each(OFFLINE_APPS)(
    "is never answered or kept by the worker of %s",
    (app) => {
      for (const surface of ["player", "gameday"])
        for (const part of parts) {
          const path = `/api/${surface}/hone/replay?guild=1&team=t&id=game-a&record=${part}`;
          const config = {
            ...{ app, version: "v", mediaVersion: "m", mark: "/assets/a.js" },
            // Not even if a build named the address by mistake.
            files: [path, `/api/${surface}/hone/replay`],
            media: [path, `/api/${surface}/hone/replay`],
            ...{ hashes: {}, types: {} },
          };
          const url = new URL(path, origins[app]).href;
          for (const [mode, destination] of [
            ["cors", ""],
            ["same-origin", ""],
            ["navigate", "document"],
          ] as const)
            expect(
              decide(
                { url, method: "GET", mode, destination, range: false },
                config,
                origins[app],
              ),
              `${mode} ${url}`,
            ).toEqual({ kind: "network" });
        }
    },
  );

  it("is held by the page in memory only", () => {
    expect(loader).toContain('{ record: "head", more: 1 }');
    // What the code does, not what a comment says.
    const code = loader.replace(/^\s*(\/\/|\/?\*).*$/gm, "");
    expect(code).not.toMatch(
      /offline|localStorage|sessionStorage|indexedDB|\bcaches\b|persist/i,
    );
  });

  it("is never asked for by the phone apps themselves, which cache no answer", () => {
    const own = Object.entries(native);
    const asking = own.filter(([, text]) =>
      /URLSessionConfiguration|\.openConnection\(/.test(text),
    );
    expect(asking.length).toBeGreaterThanOrEqual(4);
    for (const [path, text] of asking)
      expect(text, path).toMatch(/urlCache = nil|setUseCaches\(false\)/);
    for (const [path, text] of own)
      expect(text, path).not.toMatch(/hone\/replay|[?&]record=/);
  });
});
