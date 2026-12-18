import { expect, it } from "vitest";
import { TEAM_TEXT_REFUSED } from "../src/copy";
import { teamTextError } from "../src/core/team-text";

it.each([
  "I’ll KILL you!",
  "I will mu\u200brder\nyou",
  "Go ＫＩＬＬ yourself",
  "Claim your free Discord Nitro https://example.test/offer",
  "https://spam.example/ ".repeat(4),
])(
  "refuses direct threats and spam without quoting the sender (%#)",
  (text) => {
    expect(teamTextError(text)).toBe(TEAM_TEXT_REFUSED);
  },
);

it.each([
  "",
  "I’ll kill the penalty. You cover the point.",
  "Kill it tonight! Great shot.",
  "Watch the slash. Don't hurt yourself.",
  "Don't go kill yourself over a missed shot.",
  "I’m going to hang your jersey up.",
  "New captain’s name is Nitro.",
  "Discord https://discord.gg/hockey, rink https://maps.example/Nitro",
  ["Mon", "Tue", "Wed", "Thu"]
    .map((day) => `${day} https://rink.example`)
    .join("\n"),
  "https://rink.example/1 https://rink.example/2 https://rink.example/3 https://rink.example/4",
])("keeps normal team talk, names and links (%#)", (text) => {
  expect(teamTextError(text)).toBeNull();
});
