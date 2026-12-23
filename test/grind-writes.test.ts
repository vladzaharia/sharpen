import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(
  [
    "../web/apps/sharpening/{plan,sessions,ring-panes,requests-page,labels-page,label-panes}.tsx",
  ],
  { eager: true, query: "?raw", import: "default" },
);

describe("Grind's writes without a signal", () => {
  it.each(Object.entries(sources))("fail at once in %s", (_, source) => {
    // A held write leaves the form busy and is sent after the person has left.
    const writes = source.match(/\buseWrite\([^)]*\)/g) ?? [];
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) expect(write).toContain('"always"');
  });
});
