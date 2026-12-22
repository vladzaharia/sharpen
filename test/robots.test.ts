import { describe, expect, it } from "vitest";
import { allowed, parseRobots } from "../src/team/league/robots";

const rules = (...lines: string[]) =>
  parseRobots(["User-agent: *", ...lines].join("\n"));

describe("robots.txt matching", () => {
  it("lets '*' span any characters, '$' end the path, and the longest rule win", () => {
    const robots = rules(
      "Disallow: /a*/private",
      "Disallow: /*.csv$",
      "Allow: /a/b/private/open",
      "Disallow: /x*y*z",
    );
    expect(allowed(robots, "/a/b/private")).toBe(false);
    expect(allowed(robots, "/a/b/private/open")).toBe(true);
    expect(allowed(robots, "/team/1.csv")).toBe(false);
    expect(allowed(robots, "/team/1.csv?x=1")).toBe(true);
    expect(allowed(robots, "/x-z-y-z")).toBe(false);
    expect(allowed(robots, "/x-z")).toBe(true);
    expect(allowed(rules("Disallow: /ab*b$"), "/ab")).toBe(true);
    expect(allowed(rules("Disallow: /ab$"), "/ab")).toBe(false);
  });

  it("reads runs of wildcards and comment marks in one pass", () => {
    const path = `/${"a".repeat(4000)}`;
    expect(allowed(rules(`Disallow: /${"*".repeat(64)}~`), path)).toBe(true);
    const many = Array.from({ length: 200 }, () => "Disallow: /*a*a*a*a~");
    expect(allowed(rules(...many), path)).toBe(true);
    const marked = parseRobots(`${"#".repeat(400_000)}\u2028\nUser-agent: *\n`);
    expect(marked.rules).toEqual([]);
  });

  it("forbids at least as much as a rule past the limits", () => {
    for (const long of [`/p/${"*x".repeat(40)}`, `/p/${"x".repeat(3000)}`]) {
      const robots = rules(`Disallow: ${long}`, "Allow: /p/");
      expect(allowed(robots, `/p/${"x".repeat(3000)}`)).toBe(false);
      expect(allowed(robots, "/q")).toBe(true);
      expect(allowed(rules(`Allow: ${long}`, "Disallow: /p/"), long)).toBe(
        false,
      );
    }
  });

  it("fetches nothing from a file with more rules than it reads", () => {
    const many = Array.from({ length: 1001 }, (_, i) => `Disallow: /n${i}`);
    expect(allowed(rules(...many), "/team")).toBe(false);
    expect(allowed(rules(...many), "/robots.txt")).toBe(true);
    const allows = Array.from({ length: 1001 }, (_, i) => `Allow: /n${i}`);
    expect(allowed(rules(...allows), "/team")).toBe(true);
  });

  it("caps the crawl delay", () => {
    expect(rules("Crawl-delay: 30").crawlDelayMs).toBe(30_000);
    expect(rules("Crawl-delay: 1e300").crawlDelayMs).toBe(3_600_000);
  });
});
