import assert from "node:assert/strict";
import fs from "node:fs";

// The team colour fallback in web/ui.tsx must equal the --team-color token in packages/ui/src/tokens-old.css.
const read = (file) => fs.readFileSync(new URL(file, import.meta.url), "utf8");
const fallback = /TEAM_COLOR_FALLBACK = "(#[0-9a-f]{6})"/i.exec(
  read("../web/ui.tsx"),
)?.[1];
const token = /--team-color:\s*(#[0-9a-f]{6});/i.exec(
  read("../packages/ui/src/tokens-old.css"),
)?.[1];
assert.ok(fallback && token, "team colour constant and token must both exist");
assert.equal(fallback.toLowerCase(), token.toLowerCase());
