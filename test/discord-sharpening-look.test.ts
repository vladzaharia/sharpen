import { describe, expect, it } from "vitest";
import scenes, { answered, request } from "./scenes/08-sharpening";
import { stored } from "./scenes/bench";
import { club, game, sharpening, skates } from "./scenes/club";
import { brokenMode } from "./team-stub";

/** The words and control labels of the message the scene ends on. */
const seen = async (title: string) => {
  const scene = scenes.find((one) => one.title === title);
  if (!scene || !("build" in scene)) throw new Error(`No scene: ${title}`);
  const { messages } = await scene.build();
  const out: string[] = [];
  const walk = (part: unknown) => {
    if (!part || typeof part !== "object") return;
    const { content, label } = part as { content?: string; label?: string };
    if (content) out.push(content);
    if (label) out.push(`[${label}]`);
    for (const value of Object.values(part)) walk(value);
  };
  walk(messages.at(-1)?.message);
  return out.join("\n").replace(/<a?:\w+:\d+> ?/g, "");
};

describe.skipIf(brokenMode)("What a player reads about sharpening", () => {
  it("has the answer, the kit, the offer and the ways on after In", async () => {
    const words = await seen("Right after In");
    expect(words).toContain("You are in: Thu 9:30 PM vs Northshore");
    expect(words).toContain("Dark jersey, Rink 2");
    expect(words.match(/\[[^\]]+\]/g)).toEqual([
      "[Reserve a slot]",
      "[No thanks]",
      "[Next]",
      "[Calendar]",
      "[Everything]",
    ]);
  });

  it.each([
    ["The hollow he asked for", "Reserve a slot", "Browse hollows"],
    ["Request done", "Reserve a slot", "Browse hollows"],
    ["Request dismissed", "Browse hollows", "Request a hollow"],
  ])("leads on from %s", async (title, first, second) => {
    expect((await seen(title)).match(/\[[^\]]+\]/g)).toEqual([
      `[${first}]`,
      `[${second}]`,
    ]);
  });

  it("books the slot from the request's own message", async () => {
    let told = "";
    await stored(
      club("2026-12-17T10:06", game(), sharpening(), skates("Moreau")),
      async (b) => {
        await request(b);
        await answered(b, "resolved");
        await b.press("Reserve a slot");
        await b.submit({ hollow: "radius-1_2" });
        told = JSON.stringify(b.out.at(-1)?.message);
        return b.out.at(-1);
      },
    ).build();
    expect(told).toContain("Cancel");
  });
});
