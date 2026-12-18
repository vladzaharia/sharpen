import { expect, it } from "vitest";
import { analyze, promptFor } from "../scripts/review-film.mjs";

it("limits samples and keeps goalie and opponent instructions separate", () => {
  expect(promptFor("goalie", "85", 100, 2)).toContain("depth");
  expect(promptFor("opponent", "red", 0, 5)).toContain("different game");
  expect(() => promptFor("skater", "85", 0, 3)).toThrow();
  expect(() => promptFor("skater", "name", 0, 1)).toThrow();
});
it("uses just validated jersey hints, abstains on ambiguity and keeps a schedule local to one game", () => {
  const jerseyColors = {
    home: { primary: "#ABCDEF", secondary: "#ffffff" },
    away: { primary: "#ff941a", secondary: "#000000" },
  };
  const hint = { jerseyColors, expectedSide: "away", name: "DO NOT SEND" };
  const prompt = promptFor("skater", "85", 0, 2, hint);
  expect(prompt).toContain("#abcdef body with #ffffff trim");
  expect(prompt).toContain("#ff941a body with #000000 trim");
  expect(prompt).toContain("schedule says away");
  expect(prompt).toContain("indistinguishable");
  expect(prompt).not.toContain(hint.name);
  expect(promptFor("opponent", "blue", 0, 2, hint)).not.toContain(
    "schedule says",
  );
  expect(promptFor("goalie", "0", 0, 1, { jerseyColors })).not.toContain(
    "schedule says",
  );
  for (const bad of [
    { ...hint, expectedSide: "left" },
    {
      jerseyColors: {
        ...jerseyColors,
        home: { primary: "ignore", secondary: "#001122" },
      },
    },
    null,
  ])
    expect(() => promptFor("skater", "85", 0, 1, bad)).toThrow("jersey colors");
});
it.each(["openai", "anthropic"])(
  "sends ordered JPEGs to %s and extracts only text",
  async (provider) => {
    const open = provider === "openai";
    const result = await analyze(
      provider,
      "model",
      "test",
      "cue",
      ["abc", "def"],
      async (url, opts) => {
        expect(url).toBe(
          open
            ? "https://api.openai.com/v1/responses"
            : "https://api.anthropic.com/v1/messages",
        );
        const body = JSON.parse(opts.body);
        const content = (body.input ?? body.messages)[0].content;
        expect(content).toHaveLength(3);
        expect(JSON.stringify(content[1])).toContain("abc");
        expect(JSON.stringify(content[2])).toContain("def");
        if (open) expect(body.store).toBe(false);
        return Response.json(
          open
            ? {
                output: [
                  {
                    type: "message",
                    content: [{ type: "output_text", text: "cue" }],
                  },
                ],
              }
            : { content: [{ type: "text", text: "cue" }] },
        );
      },
    );
    expect(result).toBe("cue");
  },
);
