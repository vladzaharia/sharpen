import { describe, expect, it } from "vitest";
import scenes from "./scenes/08-sharpening";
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
  it("has the answer, the kit and the offer after In, and nothing else", async () => {
    const words = await seen("Right after In");
    expect(words).toContain("You are in: Thu 9:30 PM vs Northshore");
    expect(words).toContain("Dark jersey, Rink 2");
    expect(words.match(/\[[^\]]+\]/g)).toEqual([
      "[Reserve a slot]",
      "[No thanks]",
    ]);
  });
});
