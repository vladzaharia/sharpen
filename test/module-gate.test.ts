import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, type EntryKind } from "../src/core/module-registry";
import { SCOPE_HANDLERS, TEAM_SCOPES } from "../src/team/discord";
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

/** The text between the brace that opens at `open` and its match. */
function block(text: string, open: number): string {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === "{") depth++;
    if (text[at] === "}" && --depth === 0) return text.slice(open + 1, at);
  }
  return text.slice(open + 1);
}
/** The top-level keys of an object literal body, quoted or bare. */
const keysOf = (body: string) => {
  const keys: string[] = [];
  let depth = 0;
  for (const line of body.split("\n")) {
    const key = /^\s*(?:"([^"]+)"|([A-Za-z_][\w-]*))\s*:/.exec(line);
    if (depth === 0 && key) keys.push(key[1] ?? (key[2] as string));
    for (const char of line) {
      if ("{[(".includes(char)) depth++;
      if ("}])".includes(char)) depth--;
    }
  }
  return keys;
};
/** Web write actions dispatched by a `switch` on the action or a lookup table indexed by it, not by `===`. */
function dispatchedWrites(): Set<string> {
  const found = new Set<string>();
  for (const path of ["workshop.ts", "index.ts", "profile-routes.ts"]) {
    const text = source(path);
    for (const match of text.matchAll(
      /switch \((?:payload|body|input|data)\.action\)\s*\{/g,
    ))
      for (const label of block(
        text,
        match.index + match[0].length - 1,
      ).matchAll(/\bcase "([a-z-]+)":/g))
        found.add(label[1] as string);
    for (const match of text.matchAll(
      /\b(\w+)\[(?:payload|body|input|data)\.action\]/g,
    )) {
      const table = new RegExp(
        `(?:const|let) ${match[1]}\\b[^=]*=\\s*\\{`,
      ).exec(text);
      if (table)
        for (const key of keysOf(
          block(text, table.index + table[0].length - 1),
        ))
          found.add(key);
    }
  }
  return found;
}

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
      // The second segment the team router splits on: its scopes and the handlers it answers with.
      ...[...TEAM_SCOPES, ...Object.keys(SCOPE_HANDLERS)].map(
        (scope) => `tm:${scope}`,
      ),
    ]),
    // Web writes: what mutate, profileMutation and the action routes dispatch on.
    writes: new Set([
      ...all(/payload\.action === "([a-z-]+)"/g, [
        "workshop.ts",
        "index.ts",
        "profile-routes.ts",
      ]),
      ...dispatchedWrites(),
    ]),
    // Workshop calls from every route outside the Workshop. Known gap: a call through an aliased
    // variable (`const w = env.WORKSHOPS.getByName(id); w.method()`) is not matched, and no sound
    // static check exists without a type-aware pass; reviewers must declare such calls by hand.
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

  it("finds nothing the scan cannot read: no subcommands, no templated or unknown custom-id namespaces", () => {
    // A subcommand is answered under its command's key, so it would silently inherit that command's module.
    const subcommands = srcFiles.filter((path) =>
      /\.addSubcommand(?:Group)?\(/.test(source(path)),
    );
    expect(subcommands).toEqual([]);
    // A custom id built as `<namespace>:${...}` hides its action from the literal scan.
    const templated = srcFiles
      .filter((path) => path !== "core/module-registry.ts")
      .flatMap((path) =>
        [
          ...source(path).matchAll(
            /[`"'](?:sharpen|hollows|profile|teams|tm):\$\{[^}]*\}[^`"']*/g,
          ),
        ].map((match) => `${path}: ${match[0]}`),
      )
      // Idempotency keys, not custom ids.
      .filter((entry) => !/profile:\$\{actor\.id\}:/.test(entry));
    expect(templated).toEqual([]);
    // A button in a namespace no router here is scanned for.
    const namespaces = new Set(
      srcFiles.flatMap((path) =>
        [...source(path).matchAll(/custom_id:\s*[`"']([a-z]+):/g)].map(
          (match) => match[1] as string,
        ),
      ),
    );
    const known = new Set(["hollows", "profile", "tm", "sharpen"]);
    expect([...namespaces].filter((name) => !known.has(name))).toEqual([]);
  });

  it("files each post kind under the module that renders it", () => {
    for (const kind of Object.keys(teamModule.posts))
      expect(ENTRY_POINTS.posts[kind]).toBe("team");
    for (const kind of ["session", "panel"])
      expect(ENTRY_POINTS.posts[kind]).toBe("sharpening");
  });
});
