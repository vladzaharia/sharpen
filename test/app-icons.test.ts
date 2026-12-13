import { describe, expect, it } from "vitest";
import { APP_MARK_ACCENTS } from "../src/core/app-names";

const sizes = {
  "16": 16,
  "32": 32,
  "180": 180,
  "192": 192,
  "512": 512,
  "512-maskable": 512,
};
// Static assets are served from public/, so a file there is a served file.
const icons = import.meta.glob("../public/app-icons/*/*.png", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;

describe("app icons", () => {
  for (const app of Object.keys(APP_MARK_ACCENTS)) {
    for (const [name, size] of Object.entries(sizes)) {
      it(`${app}/${name}.png is a ${size} px PNG`, () => {
        const uri = icons[`../public/app-icons/${app}/${name}.png`];
        expect(uri, "missing").toBeDefined();
        const bytes = Uint8Array.from(atob(uri?.split(",")[1] ?? ""), (c) =>
          c.charCodeAt(0),
        );
        const view = new DataView(bytes.buffer);
        expect(view.getUint32(0)).toBe(0x89504e47);
        expect(view.getUint32(16)).toBe(size);
        expect(view.getUint32(20)).toBe(size);
      });
    }
  }
});
