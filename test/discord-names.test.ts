import { describe, expect, it } from "vitest";
import { escapeMarkdown, escapeText } from "../src/markdown";

// The names in the messages themselves are in discord-names-1 to -3.
describe("typed words", () => {
  it("leaves no address in a name to open", () => {
    expect(escapeMarkdown("Ice https://x.example")).not.toContain("https://");
  });

  it("keeps a plain address in a text and its lines", () => {
    expect(
      escapeText(
        "Forms: https://x.example/a_b?c=1#d.\n(https://y.example/e_(f))",
      ),
    ).toBe(
      "Forms: <https://x.example/a_b?c=1#d>.\n\\(<https://y.example/e_(f)>\\)",
    );
  });

  it("escapes a disguised link, a mention and markup in a text", () => {
    expect(escapeText("[a](https://x.example) <@1> **x**")).toBe(
      "\\[a\\]\\(<https://x.example>\\) \\<@\u200b1\\> \\*\\*x\\*\\*",
    );
  });

  it("opens no address that was cut short", () => {
    expect(escapeText("https://x.example/long…")).not.toContain("https://");
  });
});

it("a very long run of dots stays words, in an address or out of one", () => {
  const dots = ".".repeat(100_000);
  expect(escapeText(dots)).toBe(dots);
  expect(escapeText(`https://a.example/${dots}a`)).toBe(
    `https:\u200b//a.example/${dots}a`,
  );
  expect(escapeText("https://a.example/b...")).toBe("<https://a.example/b>...");
});
