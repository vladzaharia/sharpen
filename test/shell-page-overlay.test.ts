import { describe, expect, it } from "vitest";
import { staysOnPage } from "../web/shell/page-overlay";

const page = { href: "/apps/player/rules?q=a", state: {} };
const chooser = { ...page, state: { appChooser: "apps" } };
const menu = { ...page, state: { headerMenu: { label: "Account" } } };

describe("a step that leaves the page as it is", () => {
  it("is a chooser or menu going on or off its own page", () => {
    for (const layer of [chooser, menu]) {
      expect(staysOnPage(page, layer)).toBe(true);
      expect(staysOnPage(layer, page)).toBe(true);
    }
  });

  it("is not another address, the same page asked again or a first load", () => {
    expect(staysOnPage(chooser, { ...page, href: "/apps/player" })).toBe(false);
    expect(staysOnPage(page, page)).toBe(false);
    expect(staysOnPage(undefined, chooser)).toBe(false);
  });
});
