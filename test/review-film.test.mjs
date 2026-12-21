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
it("sends ordered JPEGs to OpenAI without storage and extracts only text", async () => {
  const result = await analyze(
    "openai",
    "model",
    "test",
    "cue",
    ["abc", "def"],
    async (url, opts) => {
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(opts.headers.authorization).toBe("Bearer test");
      expect(opts.redirect).toBe("error");
      const body = JSON.parse(opts.body);
      expect(body.input[0].content).toEqual([
        { type: "input_text", text: "cue" },
        { type: "input_image", image_url: "data:image/jpeg;base64,abc" },
        { type: "input_image", image_url: "data:image/jpeg;base64,def" },
      ]);
      expect(body.store).toBe(false);
      return Response.json({
        status: "completed",
        output: [
          { type: "message", content: [{ type: "output_text", text: "cue" }] },
        ],
      });
    },
  );
  expect(result).toBe("cue");
});

it.each(["anthropic", "", "other"])(
  "refuses a non-OpenAI destination (%s) before sending any images",
  async (provider) => {
    let sent = false;
    await expect(
      analyze(provider, "model", "test", "cue", ["abc"], async () => {
        sent = true;
        return Response.json({ content: [{ type: "text", text: "cue" }] });
      }),
    ).rejects.toThrow(/OpenAI/);
    expect(sent).toBe(false);
  },
);

it.each(["incomplete", "failed", "cancelled"])(
  "withholds text on a %s response",
  async (status) => {
    await expect(
      analyze("openai", "model", "test", "cue", ["abc"], async () =>
        Response.json({
          status,
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "partial" }],
            },
          ],
        }),
      ),
    ).rejects.toThrow("No complete review returned.");
  },
);
