import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, type EntryKind } from "../src/core/module-registry";
import { teamModule } from "../src/team/module";

// The real sources, as text: the dispatch tables and route handlers, not the registry's lists.
const sources = import.meta.glob<string>("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const source = (path: string) => {
  const text = sources[`../src/${path}`];
  if (text === undefined) throw new Error(`No source ${path}`);
  return text;
};
const all = (pattern: RegExp, paths: string[]) =>
  new Set(
    paths.flatMap((path) =>
      [...source(path).matchAll(pattern)].map((match) => match[1] as string),
    ),
  );
const srcFiles = Object.keys(sources)
  .map((path) => path.slice("../src/".length))
  .filter((path) => path !== "core/module-registry.ts");

/** Every Workshop entry point the code dispatches on, by kind. */
function entryPoints(): Record<EntryKind, Set<string>> {
  // Slash commands registered, and the names the Workshop and the team module answer.
  const commands = new Set([
    ...all(/\bbase\("([a-z-]+)"/g, ["commands.ts"]),
    ...all(/(?:(?<![.\w?])|data\?\.)name === "([a-z-]+)"/g, [
      "workshop.ts",
      "team/discord.ts",
    ]),
  ]);
  // Custom ids: every literal in the five namespaces, by its first two segments.
  const customIds = all(
    /["'`]((?:sharpen|hollows|profile|teams|tm):[a-z][a-z0-9-]*[a-z0-9])/g,
    srcFiles,
  );
  return {
    interactions: new Set([
      ...[...commands].map((name) => `/${name}`),
      ...customIds,
    ]),
    // Web writes: what mutate, profileMutation and the action routes dispatch on.
    writes: all(/payload\.action === "([a-z-]+)"/g, [
      "workshop.ts",
      "index.ts",
      "profile-routes.ts",
    ]),
    // Workshop calls from every route outside the Workshop.
    calls: all(
      /(?:\bworkshop|WORKSHOPS\.getByName\([^)]*\))\.([a-zA-Z]+)\(/g,
      srcFiles.filter((path) => path !== "workshop.ts"),
    ),
    // Post kinds: the team module's table and the Sharpening module's literal.
    posts: new Set([
      ...Object.keys(teamModule.posts),
      ...all(/posts: \{ ([a-z]+): kind, ([a-z]+): kind \}/g, [
        "sharpening/module.ts",
      ]),
      ...all(/posts: \{ [a-z]+: kind, ([a-z]+): kind \}/g, [
        "sharpening/module.ts",
      ]),
    ]),
  };
}

describe("the module gate allow-list", () => {
  const found = entryPoints();

  it("reads the real dispatch tables", () => {
    // If a pattern stops matching, the check below would pass on nothing.
    expect(found.interactions).toContain("/sharpen");
    expect(found.interactions).toContain("/team");
    expect(found.interactions).toContain("sharpen:reserve");
    expect(found.interactions).toContain("hollows:request");
    expect(found.interactions).toContain("tm:offer");
    expect(found.writes).toContain("post-repost");
    expect(found.writes).toContain("profile-sharpen");
    expect(found.writes).toContain("label-assign");
    expect(found.writes).toContain("equipment-pool");
    expect(found.calls).toContain("connectEquipment");
    expect(found.calls).toContain("submitTeam");
    expect(found.posts).toEqual(
      new Set(["session", "panel", ...Object.keys(teamModule.posts)]),
    );
  });

  it.each(Object.keys(ENTRY_POINTS) as EntryKind[])(
    "declares every %s with its module or as always available",
    (kind) => {
      const undeclared = [...found[kind]].filter(
        (key) => !Object.hasOwn(ENTRY_POINTS[kind], key),
      );
      expect(undeclared).toEqual([]);
    },
  );

  it("files each post kind under the module that renders it", () => {
    for (const kind of Object.keys(teamModule.posts))
      expect(ENTRY_POINTS.posts[kind]).toBe("team");
    for (const kind of ["session", "panel"])
      expect(ENTRY_POINTS.posts[kind]).toBe("sharpening");
  });
});
