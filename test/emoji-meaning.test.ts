import { describe, expect, it } from "vitest";
import registered from "../src/discord-emoji-ids.json" with { type: "json" };
import { EMOJI_FAMILY_MEANING, EMOJI_MEANING, textEmoji } from "../src/emojis";
import { messageViolations } from "./message-rules";

const sources = import.meta.glob<string>("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const names = Object.keys(EMOJI_MEANING);
const inTable = (name: string) =>
  name in EMOJI_MEANING ||
  Object.keys(EMOJI_FAMILY_MEANING).some((prefix) => name.startsWith(prefix));

describe("the emoji table", () => {
  it("gives every name one meaning and no two names the same one", () => {
    const meanings = [
      ...Object.values(EMOJI_MEANING),
      ...Object.values(EMOJI_FAMILY_MEANING),
    ].map((meaning) => meaning.toLowerCase());
    expect(
      meanings.filter((meaning, at) => meanings.indexOf(meaning) !== at),
    ).toEqual([]);
  });

  it("holds every registered emoji and nothing else", () => {
    const registeredNames = Object.keys(registered.emojis).filter(
      (name) => name in EMOJI_MEANING || !inTable(name),
    );
    expect(names.toSorted()).toEqual(registeredNames.toSorted());
  });

  it("covers every emoji the source names", () => {
    const used = new Set<string>();
    for (const [file, text] of Object.entries(sources)) {
      if (file.endsWith("/emojis.ts")) continue;
      for (const [, name] of text.matchAll(
        /(?:[eE]moji\(\s*|anyOf\(\s*|emoji: |\[\/[^\n]*\/, )"([a-z][a-z_0-9]*)"/g,
      ))
        used.add(name ?? "");
    }
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((name) => !inTable(name))).toEqual([]);
  });
});

describe("emoji beside wording", () => {
  const message = (...lines: string[]) => ({
    flags: 32768,
    components: [
      {
        type: 17,
        components: [
          { type: 10, content: lines.join("\n") },
          {
            type: 1,
            components: [
              { type: 2, style: 2, label: "Back", custom_id: "tm:me:-:back" },
            ],
          },
        ],
      },
    ],
  });
  const broken = (...lines: string[]) =>
    messageViolations(message(...lines)).filter((v) => /beside|table/.test(v));

  it("accepts each emoji beside its own meaning", () => {
    expect(
      broken(
        `${textEmoji("warning")} Need 10 to play`,
        `${textEmoji("lineup_draft")} Lineup draft`,
        `${textEmoji("lineup_published")} Lineup out`,
        `${textEmoji("cancel")} Reservation cancelled`,
      ),
    ).toEqual([]);
  });

  it("rejects an emoji beside wording of another meaning", () => {
    for (const line of [
      `${textEmoji("warning")} Schedule not available`,
      `${textEmoji("warning")} Same day · Blue Team`,
      `${textEmoji("lineup_draft")} Not placed`,
      `${textEmoji("lineup_published")} Lineup draft`,
      `${textEmoji("cancel")} Reserved`,
    ])
      expect(broken("Title", line), line).not.toEqual([]);
  });

  it("rejects a cancel button without the cancel emoji and a cancel emoji on another button", () => {
    const button = (label: string, emoji?: string) => ({
      flags: 32768,
      components: [
        {
          type: 17,
          components: [
            { type: 10, content: "Title" },
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 2,
                  label,
                  custom_id: "sharpen:cancel:1",
                  ...(emoji ? { emoji: { id: emoji } } : {}),
                },
              ],
            },
          ],
        },
      ],
    });
    const cancel = registered.emojis.cancel.id;
    expect(messageViolations(button("Cancel reservation", cancel))).toEqual([]);
    expect(messageViolations(button("Cancel reservation"))).not.toEqual([]);
    expect(messageViolations(button("Reserve", cancel))).not.toEqual([]);
  });
});
