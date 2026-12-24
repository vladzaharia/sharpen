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

  it("is a line of its list that opens or shuts", () => {
    const shut = { href: "/apps/player/schedule?mode=all", state: {} };
    const open = (field: string, id: string, inList = true) => ({
      href: `${shut.href}&${field}=${id}`,
      state: { pageDetail: { field, inList } },
    });
    const ice = open("iceTime", "a");
    expect(staysOnPage(shut, ice)).toBe(true);
    expect(staysOnPage(ice, shut)).toBe(true);
    expect(staysOnPage(ice, open("replyGame", "b"))).toBe(true);
    expect(
      staysOnPage(ice, { ...shut, href: "/apps/player/schedule?mode=mine" }),
    ).toBe(false);
    expect(staysOnPage(ice, page)).toBe(false);
    // A detail that takes the place of its list gives the list back as it was.
    expect(staysOnPage(open("rink", "a", false), shut)).toBe(false);
  });

  it("is not another address, the same page asked again or a first load", () => {
    expect(staysOnPage(chooser, { ...page, href: "/apps/player" })).toBe(false);
    expect(staysOnPage(page, page)).toBe(false);
    expect(staysOnPage(undefined, chooser)).toBe(false);
  });
});
