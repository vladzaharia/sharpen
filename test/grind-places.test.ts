import { describe, expect, it } from "vitest";
import { grindPlaces } from "../web/apps/sharpening/places";

const link = (path: string) => path;
const foot = (who?: Parameters<typeof grindPlaces>[2]) =>
  grindPlaces(link, undefined, who)
    .entries.filter((entry) => entry.group === "settings")
    .map(({ name, sign, to }) => [name, sign, to]);

describe("the foot of Grind's menu", () => {
  it("lets every reader reach help", () => {
    expect(foot()).toEqual([
      ["Help", "icon:circle-help", "/docs/player/sharpeners"],
    ]);
  });
  it("adds session posts and the account for a reader who has them", () => {
    expect(foot({ posts: true, account: "/signin" })).toEqual([
      ["Session posts", "icon:message-square", "/settings/sharpening"],
      ["Account", "icon:key-round", "/signin"],
      ["Help", "icon:circle-help", "/docs/player/sharpeners"],
    ]);
  });
});
